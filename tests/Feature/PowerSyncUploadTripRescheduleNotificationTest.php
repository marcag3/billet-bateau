<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\BookingModifiedNotification;
use App\Support\Bookings\BookingSnapshot;
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Mime\Email;
use Tests\Support\NumbersUploads;
use Tests\TestCase;

class PowerSyncUploadTripRescheduleNotificationTest extends TestCase
{
    use NumbersUploads;
    use RefreshDatabase;

    private User $staff;

    private Program $program;

    private Trip $trip;

    private Booking $booking;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo('2027-06-01T12:00:00Z');

        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create(['timezone' => 'America/Toronto']);
        $this->trip = $this->trip('2027-06-03T18:00:00Z');
        $this->booking = $this->booking('marie@example.com');
    }

    /**
     * @param  list<string>  $expected
     */
    #[TestWith(['fr', ['Nouveau départ : jeudi 3 juin 2027 à 16:30', 'Ancien départ : jeudi 3 juin 2027 à 14:00', '16 h 25']])]
    #[TestWith(['en', ['New departure: Thursday, June 3, 2027 at 4:30 PM', 'Previous departure: Thursday, June 3, 2027 at 2:00 PM', '4:25 PM']])]
    public function test_guest_reads_the_old_and_the_new_time_and_gets_the_new_calendar_file(string $locale, array $expected): void
    {
        $this->booking->update(['contact_locale' => $locale]);

        $this->upload($this->reschedule('2027-06-03T20:30:00Z'));

        $mail = $this->sentMails()->sole();
        $text = str_replace(["\u{202F}", "\u{A0}"], ' ', (string) $mail->getTextBody());
        foreach ($expected as $part) {
            $this->assertStringContainsString($part, $text);
        }
        $this->assertStringContainsString('T163000', array_values($mail->getAttachments())[0]->getBody());
    }

    public function test_each_confirmed_booking_with_an_address_gets_one_email_despite_a_replay(): void
    {
        $this->booking('paul@example.com');
        $this->booking(null);
        $this->booking('hold@example.com', ['confirmation_expires_at' => now()->addMinutes(10)]);
        $this->booking('cancelled@example.com')->delete();
        $this->booking('elsewhere@example.com', ['trip_id' => $this->trip('2027-06-04T18:00:00Z')->getKey()]);

        $this->upload($this->reschedule('2027-06-03T18:01:00Z'));
        $this->upload($this->reschedule('2027-06-03T18:01:00Z'));

        $this->assertSame(['marie@example.com', 'paul@example.com'], $this->recipients());
    }

    public function test_a_whole_row_sent_again_with_another_time_tells_the_guest_too(): void
    {
        $this->upload(['op' => 'PUT', 'type' => 'trips', 'id' => $this->trip->getKey(), 'data' => [
            'program_id' => $this->program->getKey(),
            'product_id' => $this->trip->product_id,
            'scheduled_departure_at' => '2027-06-03T20:30:00.000Z',
            'ticket_setup' => null,
        ]]);

        $this->assertSame(['marie@example.com'], $this->recipients());
    }

    public function test_a_time_changed_and_changed_back_in_one_batch_sends_nothing(): void
    {
        $this->upload($this->reschedule('2027-06-03T20:30:00Z'), $this->reschedule('2027-06-03T18:00:00Z'));

        $this->assertSame([], $this->recipients());
    }

    public function test_a_booking_changed_in_the_same_batch_gets_one_email_for_everything(): void
    {
        $this->upload(
            $this->reschedule('2027-06-03T19:00:00Z'),
            ['op' => 'PATCH', 'type' => 'bookings', 'id' => $this->booking->getKey(), 'data' => ['contact_name' => 'Marie-Eve']],
            $this->reschedule('2027-06-03T20:30:00Z'),
        );

        $text = (string) $this->sentMails()->sole()->getTextBody();
        $this->assertStringContainsString('Marie-Eve', $text);
        $this->assertStringContainsString('Nouveau départ : jeudi 3 juin 2027 à 16:30', $text);
        $this->assertStringContainsString('Ancien départ : jeudi 3 juin 2027 à 14:00', $text);
    }

    public function test_a_change_of_product_alone_sends_nothing(): void
    {
        $this->upload($this->tripPatch(['product_id' => $this->trip('2027-06-09T18:00:00Z')->product_id]));

        $this->assertSame([], $this->recipients());
    }

    /**
     * @param  list<string>  $expected
     */
    #[TestWith(['2027-06-01T11:00:00Z', '2027-06-01T14:00:00Z', ['marie@example.com']], 'postponed after its first time')]
    #[TestWith(['2027-06-01T10:00:00Z', '2027-06-01T11:00:00Z', []], 'synced after the new time')]
    public function test_only_the_new_time_says_whether_the_trip_is_past(string $before, string $after, array $expected): void
    {
        $this->trip->update(['scheduled_departure_at' => $before]);

        $this->upload($this->reschedule($after));

        $this->assertSame($expected, $this->recipients());
    }

    /**
     * @param  Closure(Booking): mixed  $arrange
     */
    #[DataProvider('guestsWithNothingToLearn')]
    public function test_a_guest_who_left_or_boarded_gets_no_email(Closure $arrange): void
    {
        $arrange($this->booking);

        $this->upload($this->reschedule('2027-06-03T20:30:00Z'));

        $this->assertSame([], $this->recipients());
    }

    /**
     * @return array<string, array{Closure(Booking): mixed}>
     */
    public static function guestsWithNothingToLearn(): array
    {
        $voyage = static fn (Booking $booking, VoyageStatus $status): Voyage => Voyage::factory()->forTrip($booking->trip)->create(['status' => $status]);

        return [
            'on the water' => [static fn (Booking $booking) => $voyage($booking, VoyageStatus::Underway)],
            'back' => [static fn (Booking $booking) => $voyage($booking, VoyageStatus::Completed)],
            'boarded' => [static fn (Booking $booking) => Passenger::factory()
                ->forVoyage($voyage($booking, VoyageStatus::Ready))->create(['booking_id' => $booking->getKey()])],
        ];
    }

    public function test_no_reminder_follows_the_email_on_the_same_day(): void
    {
        $this->booking->update(['cancel_token_hash' => hash('sha256', 'token'), 'morning_reminder_sent_at' => now()->subHour()]);

        $this->upload($this->reschedule('2027-06-01T18:00:00Z'));
        $this->travel(5)->minutes();
        $this->artisan('bookings:send-departure-reminders')->assertSuccessful();

        $this->assertSame(['marie@example.com'], $this->recipients());
    }

    public function test_an_email_that_leaves_after_the_departure_is_dropped(): void
    {
        $before = BookingSnapshot::of($this->booking->getKey());
        $this->trip->update(['scheduled_departure_at' => '2027-06-01T12:30:00Z']);
        $notification = new BookingModifiedNotification($this->booking, $before, isAboutTripTime: true);
        $this->travelTo('2027-06-01T12:31:00Z');

        Notification::sendNow(Notification::route('mail', 'marie@example.com'), $notification);

        $this->assertSame([], $this->recipients());
    }

    private function trip(string $departure): Trip
    {
        return Trip::factory()->forProgram($this->program)->create(['scheduled_departure_at' => $departure]);
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function booking(?string $email, array $attributes = []): Booking
    {
        $booking = Booking::factory()->forTrip($this->trip)->create(['contact_email' => $email, 'contact_locale' => 'fr', ...$attributes]);
        BookingTicket::factory()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($this->program)->create()->getKey(),
        ]);

        return $booking;
    }

    /**
     * @return array<string, mixed>
     */
    private function reschedule(string $departure): array
    {
        return $this->tripPatch(['scheduled_departure_at' => str_replace('Z', '.000Z', $departure)]);
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function tripPatch(array $data): array
    {
        return $this->numbered(['op' => 'PATCH', 'type' => 'trips', 'id' => $this->trip->getKey(), 'data' => $data]);
    }

    /**
     * @param  array<string, mixed>  ...$entries
     */
    private function upload(array ...$entries): void
    {
        $results = $this->actingAs($this->staff)
            ->postJson('/api/powersync/upload', ['client_id' => self::CLIENT_ID, 'crud' => $entries])
            ->assertOk()
            ->json('results.*.status');

        $this->assertSame(array_fill(0, count($entries), 'applied'), $results);
    }

    /**
     * @return Collection<int, Email>
     */
    private function sentMails(): Collection
    {
        return Mail::mailer()->getSymfonyTransport()->messages()->map(static fn ($message) => $message->getOriginalMessage());
    }

    /**
     * @return list<string>
     */
    private function recipients(): array
    {
        return $this->sentMails()
            ->map(static fn (Email $mail): string => $mail->getTo()[0]->getAddress())
            ->sort()->values()->all();
    }
}
