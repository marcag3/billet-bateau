<?php

namespace Tests\Feature;

use App\Enums\BookingCancelledBy;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\BookingCancellationNotification;
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Mime\Email;
use Tests\Support\NumbersUploads;
use Tests\TestCase;

class PowerSyncUploadBookingCancellationNotificationTest extends TestCase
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
        $this->program = Program::factory()->withOwner($this->staff)->create([
            'name' => 'Harbor Tours',
            'timezone' => 'America/Toronto',
            'email_signature' => "L'équipe du quai, 418 555-0199",
        ]);
        $this->trip = Trip::factory()->withWaterRoute()->forProgram($this->program)->create(['scheduled_departure_at' => '2027-06-03T18:00:00Z']);
        $this->booking = Booking::factory()->forTrip($this->trip)->create(['contact_email' => 'marie@example.com', 'contact_locale' => 'fr']);
        BookingTicket::factory()->create([
            'booking_id' => $this->booking->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($this->program)->create()->getKey(),
        ]);
    }

    /**
     * @param  list<string>  $expected
     */
    #[TestWith(['fr', 'Votre réservation du 3 juin à 14 h 00 est annulée', ["L'équipe de Harbor Tours a annulé votre réservation.", 'Voir les autres sorties', 'Une question ?', '418 555-0199']])]
    #[TestWith(['en', 'Your booking on June 3 at 2:00 PM is cancelled', ['The Harbor Tours team cancelled your booking.', 'See other trips', 'Any questions?', '418 555-0199']])]
    public function test_guest_reads_that_the_team_cancelled_and_can_remove_the_trip_from_the_calendar(string $locale, string $subject, array $expected): void
    {
        $this->booking->update(['contact_locale' => $locale]);

        $this->upload($this->cancellation());

        $mail = $this->sentMails()->sole();
        $this->assertSame('marie@example.com', $mail->getTo()[0]->getAddress());
        $this->assertSame($subject, $mail->getSubject());
        foreach ($expected as $part) {
            $this->assertStringContainsString($part, (string) $mail->getTextBody());
        }
        $this->assertStringContainsString('METHOD:CANCEL', array_values($mail->getAttachments())[0]->getBody());
    }

    public function test_a_replay_sends_no_second_email(): void
    {
        $batch = [$this->cancellation(), $this->restoration(), $this->cancellation()];

        $this->upload(...$batch);
        $this->upload(...$batch);

        $this->assertCount(1, $this->sentMails());
    }

    public function test_a_cancellation_undone_in_the_same_batch_announces_no_cancellation(): void
    {
        $this->upload($this->cancellation(), $this->restoration());

        $this->assertStringNotContainsString('annulée', $this->sentMails()->map->getSubject()->implode(' '));
    }

    public function test_a_booking_entered_and_cancelled_in_the_same_batch_sends_nothing(): void
    {
        $id = (string) Str::ulid();

        $this->upload(
            ['op' => 'PUT', 'type' => 'bookings', 'id' => $id, 'data' => [
                'program_id' => $this->program->getKey(),
                'trip_id' => $this->trip->getKey(),
                'contact_name' => 'Paul',
                'contact_email' => 'paul@example.com',
                'contact_phone' => null,
            ]],
            ['op' => 'PUT', 'type' => 'booking_tickets', 'id' => (string) Str::ulid(), 'data' => [
                'booking_id' => $id,
                'ticket_type_id' => $this->booking->bookingTickets()->value('ticket_type_id'),
                'name' => 'Paul',
                'email' => null,
                'country' => 'CA',
                'custom_fields' => [],
                'waiver_confirmation_id' => null,
            ]],
            [...$this->cancellation(), 'id' => $id],
        );

        $this->assertCount(0, $this->sentMails());
    }

    /**
     * @param  Closure(Booking): mixed  $arrange
     */
    #[DataProvider('cancellationsWithoutEmail')]
    public function test_nobody_is_told_of_a_cancellation_that_changes_nothing_for_them(Closure $arrange): void
    {
        $arrange($this->booking);

        $this->upload($this->cancellation());

        $this->assertCount(0, $this->sentMails());
        $this->assertSoftDeleted($this->booking);
    }

    /**
     * @return array<string, array{Closure(Booking): mixed}>
     */
    public static function cancellationsWithoutEmail(): array
    {
        return [
            'past trip' => [static fn (Booking $booking) => $booking->trip->update(['scheduled_departure_at' => now()->subMinute()])],
            'left early' => [static fn (Booking $booking) => Voyage::factory()->forTrip($booking->trip)->create(['status' => VoyageStatus::Underway])],
            'boarded' => [static fn (Booking $booking) => Passenger::factory()
                ->forVoyage(Voyage::factory()->forTrip($booking->trip)->create(['status' => VoyageStatus::Ready]))->create(['booking_id' => $booking->getKey()])],
            'no address' => [static fn (Booking $booking) => $booking->update(['contact_email' => null])],
            'on hold' => [static fn (Booking $booking) => $booking->update(['confirmation_expires_at' => now()->addMinutes(10)])],
            'no ticket' => [static fn (Booking $booking) => $booking->bookingTickets()->delete()],
            'cancelled by the guest' => [static function (Booking $booking): void {
                $booking->forceFill(['cancelled_by' => BookingCancelledBy::Customer])->save();
                $booking->delete();
            }],
        ];
    }

    public function test_a_booking_cancelled_alone_then_with_its_trip_gets_one_email(): void
    {
        $voyage = Voyage::factory()->forTrip($this->trip)->create(['status' => VoyageStatus::Ready]);
        $cancelledTrip = ['op' => 'PATCH', 'type' => 'voyages', 'id' => $voyage->getKey(), 'data' => ['status' => 'cancelled']];

        $this->upload($this->cancellation(), $cancelledTrip);
        $this->assertSame(['Votre réservation du 3 juin à 14 h 00 est annulée'], $this->sentMails()->map->getSubject()->all());

        $this->upload($this->cancellation());
        $this->assertCount(1, $this->sentMails());
    }

    public function test_an_email_that_leaves_after_the_departure_is_dropped(): void
    {
        $this->booking->forceFill(['cancelled_by' => BookingCancelledBy::Staff])->save();
        $this->booking->delete();
        $this->travelTo('2027-06-03T18:01:00Z');

        Notification::sendNow(
            Notification::route('mail', 'marie@example.com'),
            new BookingCancellationNotification($this->booking),
        );

        $this->assertCount(0, $this->sentMails());
    }

    /**
     * @return array<string, mixed>
     */
    private function cancellation(): array
    {
        return $this->bookingPatch(['deleted_at' => now()->format('Y-m-d\TH:i:s.v\Z'), 'cancelled_by' => 'staff']);
    }

    /**
     * @return array<string, mixed>
     */
    private function restoration(): array
    {
        return $this->bookingPatch(['deleted_at' => null, 'cancelled_by' => null]);
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function bookingPatch(array $data): array
    {
        return $this->numbered(['op' => 'PATCH', 'type' => 'bookings', 'id' => $this->booking->getKey(), 'data' => $data]);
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
}
