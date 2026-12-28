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
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\Support\NumbersUploads;
use Tests\TestCase;

/**
 * The app announced emails to staff, and the change reached the server after the departure: none left.
 */
class PowerSyncUploadUnsentEmailWarningTest extends TestCase
{
    use NumbersUploads;
    use RefreshDatabase;

    private const string RESCHEDULED = "Le changement d'heure de la sortie de 14 h 30 a été reçu après le départ : 1 client n'a pas été prévenu.";

    private const string CANCELLED = "Prévenez Marie : l'annulation de sa réservation pour la sortie de 14 h 00 a été reçue après le départ, et aucun courriel n'est parti.";

    private User $staff;

    private Program $program;

    private Trip $trip;

    private Booking $booking;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo('2027-06-03T17:00:00Z');

        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create(['timezone' => 'America/Toronto']);
        $this->trip = Trip::factory()->forProgram($this->program)->create(['scheduled_departure_at' => '2027-06-03T18:00:00Z']);
        $this->booking = $this->booking('Marie');

        $this->travelTo('2027-06-03T19:00:00Z');
    }

    #[TestWith(['fr', 1, self::RESCHEDULED])]
    #[TestWith(['fr', 2, "Le changement d'heure de la sortie de 14 h 30 a été reçu après le départ : 2 clients n'ont pas été prévenus."])]
    #[TestWith(['en', 1, 'The time change of the 2:30 PM trip was received after the departure: 1 guest was not told.'])]
    #[TestWith(['en', 2, 'The time change of the 2:30 PM trip was received after the departure: 2 guests were not told.'])]
    public function test_staff_read_how_many_guests_were_not_told_of_a_new_time(string $locale, int $count, string $expected): void
    {
        if ($count === 2) {
            $this->booking('Paul');
        }

        $this->assertSame([[$expected]], $this->upload([$this->reschedule('18:30')], $locale));
        $this->assertCount(0, $this->sentMails());
    }

    #[TestWith(['fr', self::CANCELLED])]
    #[TestWith(['en', 'Let Marie know: the cancellation of their booking on the 2:00 PM trip was received after the departure, and no email was sent.'])]
    public function test_staff_read_which_guest_was_not_told_of_a_cancellation(string $locale, string $expected): void
    {
        $this->assertSame([[$expected]], $this->upload([$this->cancellation()], $locale));
        $this->assertCount(0, $this->sentMails());
    }

    public function test_a_departure_before_the_scheduled_time_counts_as_one(): void
    {
        $this->travelTo('2027-06-03T17:50:00Z');
        Voyage::factory()->forTrip($this->trip)->create(['status' => VoyageStatus::Underway]);

        $this->assertSame([[self::RESCHEDULED]], $this->upload([$this->reschedule('18:30')]));
        $this->assertSame(
            [[str_replace('14 h 00', '14 h 30', self::CANCELLED)]],
            $this->upload([$this->cancellation()]),
        );
    }

    /**
     * The answer to the first upload may be lost: the device sends the batch again, and shows the last answer.
     */
    public function test_a_batch_sent_again_gives_the_same_warnings(): void
    {
        $paul = $this->booking('Paul');
        $batch = [$this->reschedule('18:30'), $this->cancellation($paul)];
        $expected = [
            [self::RESCHEDULED],
            ["Prévenez Paul : l'annulation de sa réservation pour la sortie de 14 h 30 a été reçue après le départ, et aucun courriel n'est parti."],
        ];

        $this->assertSame($expected, $this->upload($batch));
        $this->travel(5)->minutes();
        $this->assertSame($expected, $this->upload($batch));
    }

    public function test_a_batch_sent_again_after_the_departure_does_not_deny_the_emails_that_left_before(): void
    {
        $this->travelTo('2027-06-03T17:30:00Z');
        $batch = [$this->reschedule('18:30'), $this->cancellation($this->booking('Paul'))];

        $this->assertSame([null, null], $this->upload($batch));
        $this->assertCount(2, $this->sentMails());

        $this->travelTo('2027-06-03T19:00:00Z');
        $this->assertSame([null, null], $this->upload($batch));
    }

    public function test_several_changes_of_time_give_one_warning_with_the_last_time(): void
    {
        $this->assertSame(
            [[self::RESCHEDULED], null],
            $this->upload([$this->reschedule('18:45'), $this->reschedule('18:30', previous: '18:45')]),
        );
    }

    public function test_a_time_put_back_in_the_same_batch_gives_no_warning_even_when_sent_again(): void
    {
        $batch = [$this->reschedule('18:30'), $this->reschedule('18:00', previous: '18:30')];

        $this->assertSame([null, null], $this->upload($batch));
        $this->assertSame([null, null], $this->upload($batch));
    }

    public function test_a_cancellation_undone_in_the_same_batch_gives_no_warning(): void
    {
        $restoration = $this->patchEntry('bookings', $this->booking, ['deleted_at' => null, 'cancelled_by' => null]);

        $this->assertSame([null, null], $this->upload([$this->cancellation(), $restoration]));
    }

    /**
     * Its own changes make an email leave, even late, and that email gives the new time.
     */
    public function test_a_guest_whose_booking_changed_in_the_same_batch_was_told(): void
    {
        $this->booking('Paul');
        $rename = $this->patchEntry('bookings', $this->booking, ['contact_name' => 'Marie-Eve']);

        $this->assertSame([[self::RESCHEDULED], null], $this->upload([$this->reschedule('18:30'), $rename]));
        $this->assertCount(1, $this->sentMails());
    }

    public function test_a_booking_entered_in_the_same_batch_counts_for_nobody(): void
    {
        $this->booking->forceDelete();
        $id = (string) Str::ulid();
        $batch = [
            ['op' => 'PUT', 'type' => 'bookings', 'id' => $id, 'data' => [
                'program_id' => $this->program->getKey(),
                'trip_id' => $this->trip->getKey(),
                'contact_name' => 'Paul',
                'contact_email' => 'paul@example.com',
                'contact_phone' => null,
            ]],
            $this->reschedule('18:30'),
        ];

        $this->assertSame([null, null], $this->upload($batch));
        $this->assertSame([null, null], $this->upload($batch));
    }

    /**
     * Such as the correction of a trip already gone, or a write queued by an older version of the app.
     */
    public function test_a_change_that_announced_no_email_gives_no_warning(): void
    {
        $reschedule = $this->reschedule('18:30');
        unset($reschedule['data']['announced_previous_departure_at']);
        $cancellation = $this->cancellation();
        unset($cancellation['data']['is_email_announced']);

        $this->assertSame([null, null], $this->upload([$reschedule, $cancellation]));
    }

    public function test_a_trip_postponed_to_a_time_still_ahead_gives_no_warning(): void
    {
        $this->assertSame([null], $this->upload([$this->reschedule('20:30')]));
        $this->assertCount(1, $this->sentMails());
    }

    public function test_a_booking_that_someone_else_had_cancelled_before_gives_no_warning(): void
    {
        $this->travelTo('2027-06-03T17:10:00Z');
        $this->upload([$this->cancellation(at: '17:10')]);
        $this->travelTo('2027-06-03T19:00:00Z');

        $this->assertSame([null], $this->upload([$this->cancellation()]));
    }

    public function test_a_guest_on_board_is_only_reported_as_boarded(): void
    {
        $voyage = Voyage::factory()->forTrip($this->booking->trip)->create(['status' => VoyageStatus::Underway]);
        Passenger::factory()->forVoyage($voyage)->create(['booking_id' => $this->booking->getKey()]);

        $this->assertSame([null], $this->upload([$this->reschedule('18:30')]));
        $this->assertSame([["Quelqu'un avait déjà embarqué avec cette réservation et reste au manifeste."]], $this->upload([$this->cancellation()]));
    }

    /**
     * @param  Closure(Booking): mixed  $arrange
     */
    #[DataProvider('guestsWhoHadNoEmailToGet')]
    public function test_a_guest_who_had_no_email_to_get_gives_no_warning(Closure $arrange): void
    {
        $arrange($this->booking);

        $this->assertSame([null], $this->upload([$this->reschedule('18:30')]));
        $this->assertSame([null], $this->upload([$this->cancellation()]));
    }

    /**
     * @return array<string, array{Closure(Booking): mixed}>
     */
    public static function guestsWhoHadNoEmailToGet(): array
    {
        return [
            'no address' => [static fn (Booking $booking) => $booking->update(['contact_email' => ' '])],
            'on hold' => [static fn (Booking $booking) => $booking->update(['confirmation_expires_at' => now()->addMinutes(10)])],
            'expired' => [static fn (Booking $booking) => $booking->update(['confirmation_expires_at' => now()->subMinute()])],
        ];
    }

    private function booking(string $name): Booking
    {
        $booking = Booking::factory()->forTrip($this->trip)->create([
            'contact_name' => $name,
            'contact_email' => Str::lower($name).'@example.com',
            'contact_locale' => 'fr',
        ]);
        BookingTicket::factory()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($this->program)->create()->getKey(),
        ]);

        return $booking;
    }

    /**
     * @return array<string, mixed>
     */
    private function reschedule(string $time, string $previous = '18:00'): array
    {
        return $this->patchEntry('trips', $this->trip, [
            'scheduled_departure_at' => "2027-06-03T{$time}:00.000Z",
            'announced_previous_departure_at' => "2027-06-03T{$previous}:00.000Z",
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function cancellation(?Booking $booking = null, string $at = '17:15'): array
    {
        return $this->patchEntry('bookings', $booking ?? $this->booking, [
            'deleted_at' => "2027-06-03T{$at}:10.123Z",
            'cancelled_by' => 'staff',
            'is_email_announced' => true,
        ]);
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function patchEntry(string $type, Trip|Booking $row, array $data): array
    {
        return $this->numbered(['op' => 'PATCH', 'type' => $type, 'id' => $row->getKey(), 'data' => $data]);
    }

    /**
     * @param  list<array<string, mixed>>  $entries
     * @return list<list<string>|null> The warnings of each entry.
     */
    private function upload(array $entries, string $locale = 'fr'): array
    {
        $results = $this->actingAs($this->staff)
            ->postJson('/api/powersync/upload', ['client_id' => self::CLIENT_ID, 'crud' => $entries], ['Accept-Language' => $locale])
            ->assertOk()
            ->json('results');

        $this->assertSame(array_fill(0, count($entries), 'applied'), array_column($results, 'status'));

        return array_map(static fn (array $result): ?array => $result['warnings'] ?? null, $results);
    }

    /**
     * @return array<array-key, mixed>
     */
    private function sentMails(): array
    {
        return Mail::mailer()->getSymfonyTransport()->messages()->all();
    }
}
