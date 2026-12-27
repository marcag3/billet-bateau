<?php

namespace Tests\Feature;

use App\Data\PowerSync\Voyages\VoyagePatchData;
use App\Enums\BookingCancelledBy;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\TripCancellationNotification;
use App\Support\Voyages\VoyageLifecycle;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

/**
 * A device offline puts a booking on a trip that was cancelled meanwhile: the booking is cancelled with it.
 */
class PowerSyncUploadCancelledTripBookingTest extends TestCase
{
    use RefreshDatabase;

    private const string WARNING = 'Let Marie Tremblay know: the 2:00 PM trip had been cancelled, and this booking with it.';

    private const string BOARDED = 'This departure had been cancelled. This guest is on its manifest: check where they are.';

    private User $staff;

    private Program $program;

    private TicketType $ticketType;

    private Trip $trip;

    private Voyage $voyage;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        $this->travelTo('2026-07-01 12:00:00');

        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create(['timezone' => 'America/Vancouver']);
        $this->ticketType = TicketType::factory()->forProgram($this->program)->create();
        $this->trip = $this->trip();
        $this->voyage = Voyage::factory()->forTrip($this->trip)->create(['status' => VoyageStatus::Ready]);
    }

    #[TestWith(['en', self::WARNING])]
    #[TestWith(['fr', 'Prévenez Marie Tremblay : la sortie de 14 h 00 avait été annulée, et cette réservation avec elle.'])]
    public function test_sale_is_cancelled_with_the_trip_and_reported_once_with_all_its_tickets(string $locale, string $warning): void
    {
        $this->cancelTrip();
        $sale = $this->sale();

        $this->upload($sale, $locale)
            ->assertJsonPath('results.*.status', ['applied', 'applied', 'applied', 'applied'])
            ->assertJsonPath('results.*.warnings', [[$warning], null, null, null]);

        $booking = $this->assertCancelledWithTrip($sale[0]['id']);
        $this->assertSame(['Marie', 'Paul'], $booking->bookingTickets()->orderBy('name')->pluck('name')->all());
        Notification::assertSentOnDemandTimes(TripCancellationNotification::class, 1);
        Notification::assertSentOnDemand(
            TripCancellationNotification::class,
            static fn (TripCancellationNotification $notification, array $channels, object $notifiable): bool => $notifiable->routes['mail'] === 'marie@example.com'
                && $notification->booking->is($booking)
                && $notification->booking->bookingTickets->count() === 2,
        );
    }

    public function test_sale_sent_again_gives_the_same_answer_without_another_email(): void
    {
        $this->cancelTrip();
        $sale = $this->sale();

        $first = $this->upload($sale);
        $replayed = $this->upload($sale);

        $this->assertSame($first->json(), $replayed->json());
        $this->assertCancelledWithTrip($sale[0]['id']);
        Notification::assertCount(1);
    }

    public function test_restoring_the_trip_brings_the_booking_back_and_a_replay_leaves_it_active(): void
    {
        $this->cancelTrip();
        $sale = $this->sale();
        $this->upload($sale);

        app(VoyageLifecycle::class)->change($this->voyage->refresh(), new VoyagePatchData(status: 'ready'));
        Notification::fake();
        $this->upload($sale)->assertJsonPath('results.*.warnings', [null, null, null, null]);

        $booking = Booking::query()->findOrFail($sale[0]['id']);
        $this->assertNull($booking->cancelled_by);
        $this->assertNull($booking->cancelled_by_voyage_id);
        $this->assertSame(2, $booking->bookingTickets()->count());
        Notification::assertSentOnDemandTimes(TripCancellationNotification::class, 0);
    }

    public function test_sale_on_a_trip_restored_before_it_arrives_is_an_ordinary_one(): void
    {
        $this->cancelTrip();
        app(VoyageLifecycle::class)->change($this->voyage->refresh(), new VoyagePatchData(status: 'ready'));
        $sale = $this->sale();

        $this->upload($sale)->assertJsonPath('results.*.warnings', [null, null, null, null]);

        $this->assertNotSoftDeleted('bookings', ['id' => $sale[0]['id']]);
        Notification::assertSentOnDemandTimes(TripCancellationNotification::class, 0);
    }

    public function test_guest_without_an_email_address_is_only_reported(): void
    {
        $this->cancelTrip();
        $sale = $this->sale(['contact_email' => null]);

        $this->upload($sale)->assertJsonPath('results.0.warnings', [self::WARNING]);

        $this->assertCancelledWithTrip($sale[0]['id']);
        Notification::assertNothingSent();
    }

    public function test_trip_cancelled_between_two_uploads_of_a_sale_keeps_its_tickets_and_reports_it(): void
    {
        [$booking, $firstTicket, $secondTicket, $answers] = $this->sale();

        $this->upload([$booking, $firstTicket])->assertJsonPath('results.*.warnings', [null, null]);
        $this->cancelTrip();
        $this->upload([$secondTicket, $answers])
            ->assertJsonPath('results.*.status', ['applied', 'applied'])
            ->assertJsonPath('results.*.warnings', [[self::WARNING], null]);

        $this->assertSame(2, $this->assertCancelledWithTrip($booking['id'])->bookingTickets()->count());
        Notification::assertCount(1);
    }

    public function test_ticket_removed_from_the_sale_before_it_arrives_does_not_come_back_with_the_trip(): void
    {
        $this->cancelTrip();
        $sale = $this->sale();

        $this->upload([...$sale, ['op' => 'DELETE', 'type' => 'booking_tickets', 'id' => $sale[2]['id']]]);

        $this->assertSame([$sale[1]['id']], $this->assertCancelledWithTrip($sale[0]['id'])->bookingTickets()->pluck('id')->all());
    }

    public function test_sale_taken_back_by_the_same_device_is_neither_reported_nor_restored_with_the_trip(): void
    {
        $this->cancelTrip();
        $sale = $this->sale();

        $this->upload([
            ...$sale,
            $this->entry('PATCH', 'bookings', $sale[0]['id'], ['deleted_at' => now()->toIso8601String()]),
        ])->assertJsonPath('results.*.warnings', [null, null, null, null, null]);

        $this->assertSoftDeleted('bookings', ['id' => $sale[0]['id'], 'cancelled_by_voyage_id' => null]);
        Notification::assertNothingSent();
    }

    public function test_group_that_boarded_in_full_is_reported_by_its_passengers_only(): void
    {
        $this->cancelTrip();
        $sale = $this->sale();
        $day = [...$sale, ...$this->boarding($sale[0]['id'], $sale[1], $sale[2])];

        $first = $this->upload($day)
            ->assertJsonPath('results.*.status', array_fill(0, 8, 'applied'))
            ->assertJsonPath('results.*.warnings', [null, null, null, null, null, null, [self::BOARDED], [self::BOARDED]]);

        $this->assertSame($first->json(), $this->upload($day)->json());
        $this->assertSame(2, $this->assertCancelledWithTrip($sale[0]['id'])->passengers()->count());
        $this->assertSame(VoyageStatus::Cancelled, $this->voyage->fresh()->status);
    }

    public function test_group_that_boarded_in_part_is_reported_for_those_who_did_not(): void
    {
        $this->cancelTrip();
        $sale = $this->sale();

        $this->upload([...$sale, ...$this->boarding($sale[0]['id'], $sale[1])])
            ->assertJsonPath('results.*.warnings', [[self::WARNING], null, null, null, null, null, [self::BOARDED]]);
    }

    public function test_guest_boarded_twice_does_not_hide_the_rest_of_the_group(): void
    {
        $this->cancelTrip();
        $sale = $this->sale();
        $boarding = $this->boarding($sale[0]['id'], $sale[1]);
        $secondBoarding = $this->boarding($sale[0]['id'], $sale[1]);

        $this->upload([...$sale, ...$boarding, ...$secondBoarding])
            ->assertJsonPath('results.*.warnings', [[self::WARNING], null, null, null, null, null, [self::BOARDED], null, null, null]);
    }

    public function test_booking_moved_to_a_cancelled_trip_is_cancelled_with_it_even_when_full(): void
    {
        $this->trip->product->update(['capacity' => 0]);
        $booking = $this->booking($this->trip());
        $this->cancelTrip();
        $move = [$this->entry('PATCH', 'bookings', $booking->getKey(), ['trip_id' => $this->trip->getKey()])];

        foreach (['the move', 'the move sent again'] as $attempt) {
            $this->upload($move)
                ->assertJsonPath('results.0.status', 'applied')
                ->assertJsonPath('results.0.warnings', [self::WARNING]);
        }

        $this->assertSame($this->trip->getKey(), $this->assertCancelledWithTrip($booking->getKey())->trip_id);
        Notification::assertSentOnDemandTimes(TripCancellationNotification::class, 1);
        Notification::assertCount(1);
    }

    public function test_booking_restored_on_a_cancelled_trip_is_cancelled_with_it(): void
    {
        $booking = $this->booking($this->trip, ['cancelled_by' => BookingCancelledBy::Customer]);
        $booking->delete();
        $this->cancelTrip();
        $restoration = [$this->entry('PATCH', 'bookings', $booking->getKey(), ['deleted_at' => null])];

        foreach (['the restoration', 'the restoration sent again'] as $attempt) {
            $this->upload($restoration)
                ->assertJsonPath('results.0.status', 'applied')
                ->assertJsonPath('results.0.warnings', [self::WARNING]);
        }

        $this->assertCancelledWithTrip($booking->getKey());
        Notification::assertCount(1);
    }

    /**
     * The guest whose delay had passed got no email when the trip was cancelled.
     */
    #[TestWith(['2026-07-01 11:00:00', 1])]
    #[TestWith(['2026-07-01 13:00:00', 0])]
    public function test_booking_confirmed_on_a_cancelled_trip_is_reported(string $expiresAt, int $emails): void
    {
        $booking = $this->booking($this->trip, ['confirmation_expires_at' => $expiresAt]);
        $this->cancelTrip();
        Notification::fake();
        $confirmation = [$this->entry('PATCH', 'bookings', $booking->getKey(), ['confirmation_expires_at' => null])];

        foreach (['the confirmation', 'the confirmation sent again'] as $attempt) {
            $this->upload($confirmation)->assertJsonPath('results.0.warnings', [self::WARNING]);
        }

        $this->assertTrue($this->assertCancelledWithTrip($booking->getKey())->isConfirmed());
        Notification::assertSentOnDemandTimes(TripCancellationNotification::class, $emails);
    }

    public function test_booking_left_active_on_a_cancelled_trip_is_cancelled_by_its_next_change(): void
    {
        $this->cancelTrip();
        $booking = $this->booking($this->trip);

        $this->upload([$this->entry('PATCH', 'bookings', $booking->getKey(), ['contact_phone' => '514 555-0100'])])
            ->assertJsonPath('results.0.warnings', [self::WARNING]);

        $this->assertSame('514 555-0100', $this->assertCancelledWithTrip($booking->getKey())->contact_phone);
        Notification::assertCount(1);
    }

    public function test_sale_cancelled_on_its_own_stays_so_when_it_is_sent_again_after_the_trip_is_cancelled(): void
    {
        $sale = $this->sale();
        $this->upload($sale);
        Booking::query()->findOrFail($sale[0]['id'])->delete();
        $this->cancelTrip();

        $this->upload([$sale[0]])->assertJsonPath('results.*.warnings', [null]);

        $this->assertSoftDeleted('bookings', ['id' => $sale[0]['id'], 'cancelled_by_voyage_id' => null]);
        Notification::assertSentOnDemandTimes(TripCancellationNotification::class, 0);
    }

    private function trip(): Trip
    {
        $trip = Trip::factory()->withWaterRoute()->forProgram($this->program)->create([
            'scheduled_departure_at' => '2026-07-08 21:00:00',
        ]);
        $trip->product->update(['capacity' => 10]);

        return $trip;
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function booking(Trip $trip, array $attributes = []): Booking
    {
        $booking = Booking::factory()->forTrip($trip)->create([
            'contact_name' => 'Marie Tremblay',
            'contact_email' => 'marie@example.com',
            ...$attributes,
        ]);
        BookingTicket::factory()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $this->ticketType->getKey(),
        ]);

        return $booking;
    }

    private function cancelTrip(): void
    {
        app(VoyageLifecycle::class)->cancel($this->voyage);
    }

    private function assertCancelledWithTrip(string $bookingId): Booking
    {
        $booking = Booking::onlyTrashed()->findOrFail($bookingId);
        $this->assertSame(BookingCancelledBy::Staff, $booking->cancelled_by);
        $this->assertSame($this->voyage->getKey(), $booking->cancelled_by_voyage_id);

        return $booking;
    }

    /**
     * A booking, its two tickets and an answer corrected afterwards.
     *
     * @param  array<string, mixed>  $contact
     * @return list<array<string, mixed>>
     */
    private function sale(array $contact = []): array
    {
        $bookingId = (string) Str::ulid();
        $ticketIds = [(string) Str::ulid(), (string) Str::ulid()];

        return [
            $this->entry('PUT', 'bookings', $bookingId, [
                'program_id' => $this->program->getKey(),
                'trip_id' => $this->trip->getKey(),
                'contact_name' => 'Marie Tremblay',
                'contact_email' => 'marie@example.com',
                ...$contact,
            ]),
            ...array_map(fn (string $id, string $name): array => $this->entry('PUT', 'booking_tickets', $id, [
                'booking_id' => $bookingId,
                'ticket_type_id' => $this->ticketType->getKey(),
                'name' => $name,
                'country' => 'CA',
                'custom_fields' => [],
            ]), $ticketIds, ['Marie', 'Paul']),
            $this->entry('PATCH', 'booking_tickets', $ticketIds[1], ['custom_fields' => ['Allergies' => 'Aucune']]),
        ];
    }

    /**
     * @param  array<string, mixed>  ...$tickets
     * @return list<array<string, mixed>>
     */
    private function boarding(string $bookingId, array ...$tickets): array
    {
        return [
            $this->entry('PUT', 'voyages', $this->voyage->getKey(), [
                'program_id' => $this->program->getKey(),
                'trip_id' => $this->trip->getKey(),
                'water_route_id' => $this->voyage->water_route_id,
                'status' => 'ready',
            ]),
            $this->entry('PUT', 'check_ins', $bookingId, [
                'booking_id' => $bookingId,
                'voyage_id' => $this->voyage->getKey(),
            ]),
            ...array_map(fn (array $ticket): array => $this->entry('PUT', 'passengers', (string) Str::ulid(), [
                'voyage_id' => $this->voyage->getKey(),
                'name' => $ticket['data']['name'],
                'booking_id' => $bookingId,
                'booking_ticket_id' => $ticket['id'],
                'check_in_id' => $bookingId,
            ]), $tickets),
        ];
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function entry(string $op, string $type, string $id, array $data): array
    {
        return ['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data];
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     */
    private function upload(array $crud, string $locale = 'en'): TestResponse
    {
        return $this->actingAs($this->staff)
            ->postJson('/api/powersync/upload', ['crud' => $crud], ['Accept-Language' => $locale])
            ->assertOk()
            ->assertJsonCount(count($crud), 'results');
    }
}
