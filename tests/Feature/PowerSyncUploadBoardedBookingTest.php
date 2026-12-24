<?php

namespace Tests\Feature;

use App\Actions\CancelPublicBookingAction;
use App\Actions\CancelVoyageAction;
use App\Actions\ChangeCustomerBookingTripAction;
use App\Actions\ReduceCustomerBookingAction;
use App\Enums\BookingCancelledBy;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\CheckIn;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Support\Trips\TripSeatOccupancy;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * Someone boards, and their booking or their departure is cancelled or changed, in any order.
 */
class PowerSyncUploadBoardedBookingTest extends TestCase
{
    use RefreshDatabase;

    private const string CANCELLED = 'This booking had been cancelled. This guest stays on the manifest, and the booking stays cancelled.';

    private const string MOVED = 'This booking had been moved to another trip. This guest stays on the manifest without it: change or cancel the booking if they no longer need it.';

    private const string OVER_CAPACITY = 'This trip now has more people than seats.';

    private User $staff;

    private Program $program;

    private TicketType $ticketType;

    private Trip $trip;

    private Voyage $voyage;

    private Booking $booking;

    protected function setUp(): void
    {
        parent::setUp();

        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create([
            'is_active' => true,
            'end_date' => now()->addYear(),
        ]);
        $this->ticketType = TicketType::factory()->forProgram($this->program)->create(['min_per_purchase' => 0]);
        $this->trip = $this->trip();
        // Guests can no longer cancel or change once a departure is ready.
        $this->voyage = Voyage::factory()->forTrip($this->trip)->create(['status' => VoyageStatus::Draft]);
        $this->booking = $this->booking($this->trip, tickets: 2);
    }

    public function test_guest_who_cancelled_online_but_boarded_stays_on_the_manifest(): void
    {
        app(CancelPublicBookingAction::class)->cancelBooking($this->booking, 'booking');
        Notification::fake();
        $boarding = $this->boarding($this->booking->bookingTickets->first());

        $first = $this->upload($boarding);
        $replayed = $this->upload($boarding);

        $first->assertJsonPath('results.*.status', ['applied', 'applied'])
            ->assertJsonPath('results.*.warnings', [null, [self::CANCELLED]]);
        $this->assertSame($first->json(), $replayed->json());

        $passenger = Passenger::query()->sole();
        $this->assertSame($this->voyage->getKey(), $passenger->voyage_id);
        $this->assertSame($this->booking->getKey(), $passenger->booking_id);
        $this->assertSame($this->booking->getKey(), $passenger->check_in_id);
        $this->assertSoftDeleted($this->booking);
        $this->assertSame(BookingCancelledBy::Customer, $this->booking->fresh()->cancelled_by);
        // The guest who did not come gives up their seat.
        $this->assertSame(1, TripSeatOccupancy::forTrip($this->trip->getKey()));
        Notification::assertNothingSent();
    }

    public function test_booking_cancelled_between_the_check_in_and_its_passenger_keeps_the_passenger(): void
    {
        [$checkIn, $passenger] = $this->boarding($this->booking->bookingTickets->first());

        $this->upload([$checkIn])->assertJsonPath('results.0.warnings', null);
        $this->upload([$this->cancellationByStaff()]);
        $this->upload([$passenger])->assertJsonPath('results.0.warnings', [self::CANCELLED]);

        $this->assertDatabaseHas('passengers', [
            'booking_id' => $this->booking->getKey(),
            'check_in_id' => $this->booking->getKey(),
        ]);
    }

    public function test_staff_cancelling_a_booking_after_boarding_are_told_and_keep_the_passenger(): void
    {
        $this->upload($this->boarding($this->booking->bookingTickets->first()));

        $this->upload([$this->cancellationByStaff()])
            ->assertJsonPath('results.0.status', 'applied')
            ->assertJsonPath('results.0.warnings', ['Someone had already boarded with this booking. They stay on the manifest.']);

        $this->assertSoftDeleted($this->booking);
        $this->assertDatabaseHas('passengers', ['booking_id' => $this->booking->getKey()]);
        $this->assertSame(1, TripSeatOccupancy::forTrip($this->trip->getKey()));
    }

    public function test_guest_who_moved_online_but_boarded_the_first_trip_stays_on_its_manifest(): void
    {
        $newTrip = $this->trip();
        app(ChangeCustomerBookingTripAction::class)->handle($this->booking, $newTrip->getKey());
        $boarding = $this->boarding($this->booking->bookingTickets->first());

        $first = $this->upload($boarding);
        $replayed = $this->upload($boarding);

        $first->assertJsonPath('results.*.status', ['applied', 'applied'])
            ->assertJsonPath('results.*.warnings', [null, [self::MOVED]]);
        $this->assertSame($first->json(), $replayed->json());
        $this->assertBoardedWithoutBooking($newTrip);
    }

    public function test_booking_moved_by_staff_after_boarding_gives_the_same_result(): void
    {
        $newTrip = $this->trip();
        $this->upload($this->boarding($this->booking->bookingTickets->first()));

        $this->upload([$this->entry('PATCH', 'bookings', $this->booking->getKey(), ['trip_id' => $newTrip->getKey()])])
            ->assertJsonPath('results.0.warnings', [
                'Someone had already boarded with this booking on its previous trip. They stay on that manifest, without the booking.',
            ]);

        $this->assertBoardedWithoutBooking($newTrip);
    }

    public function test_guest_whose_seat_was_removed_online_stays_on_the_manifest(): void
    {
        $removed = $this->booking->bookingTickets->sortBy('id')->last();
        app(ReduceCustomerBookingAction::class)->handle($this->booking, [$this->ticketType->getKey() => 1]);
        $this->assertModelMissing($removed);

        $this->upload($this->boarding($removed))
            ->assertJsonPath('results.*.warnings', [null, [
                'The ticket of this guest is no longer on the booking. They stay on the manifest without it.',
            ]]);

        $this->assertDatabaseHas('passengers', [
            'booking_id' => $this->booking->getKey(),
            'booking_ticket_id' => null,
        ]);
    }

    public function test_cancelling_a_departure_keeps_whoever_had_boarded_with_their_check_in(): void
    {
        $walkIn = Passenger::factory()->forVoyage($this->voyage)->create();
        $this->upload($this->boarding($this->booking->bookingTickets->first()));

        $this->upload([$this->entry('PATCH', 'voyages', $this->voyage->getKey(), ['status' => 'cancelled'])])
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertSame(VoyageStatus::Cancelled, $this->voyage->fresh()->status);
        $this->assertSoftDeleted($this->booking);
        $this->assertModelExists($walkIn);
        $this->assertDatabaseHas('passengers', [
            'voyage_id' => $this->voyage->getKey(),
            'booking_id' => $this->booking->getKey(),
            'check_in_id' => $this->booking->getKey(),
        ]);
        $this->assertDatabaseHas('check_ins', ['id' => $this->booking->getKey(), 'voyage_id' => $this->voyage->getKey()]);
        // The guest of the booking who had not boarded gives up their seat.
        $this->assertSame(2, TripSeatOccupancy::forTrip($this->trip->getKey()));
    }

    public function test_restoring_a_departure_leaves_boarded_guests_on_board_and_counts_each_seat_once(): void
    {
        $this->upload($this->boarding($this->booking->bookingTickets->first()));
        $passengerId = Passenger::query()->sole()->getKey();

        foreach (['cancelled', 'draft'] as $status) {
            $this->upload([$this->entry('PATCH', 'voyages', $this->voyage->getKey(), ['status' => $status])])
                ->assertJsonPath('results.0.status', 'applied');
        }
        // Another device boarded the same guest before it heard of the cancellation.
        $this->upload($this->boarding($this->booking->bookingTickets->first()))
            ->assertJsonPath('results.*.status', ['applied', 'applied']);

        $this->assertSame(VoyageStatus::Draft, $this->voyage->fresh()->status);
        $this->assertNotSoftDeleted($this->booking);
        $passenger = Passenger::query()->sole();
        $this->assertSame($passengerId, $passenger->getKey());
        $this->assertSame($this->booking->getKey(), $passenger->check_in_id);
        $this->assertSame(2, TripSeatOccupancy::forTrip($this->trip->getKey()));
    }

    public function test_guest_boarded_on_a_departure_cancelled_by_staff_stays_on_its_manifest(): void
    {
        CancelVoyageAction::run($this->voyage, $this->staff->getKey());

        $this->upload($this->boarding($this->booking->bookingTickets->first()))
            ->assertJsonPath('results.*.warnings', [null, [
                'This departure had been cancelled. This guest is on its manifest: check where they are.',
            ]]);

        $this->assertDatabaseHas('passengers', [
            'voyage_id' => $this->voyage->getKey(),
            'booking_id' => $this->booking->getKey(),
        ]);
        $this->assertSame(VoyageStatus::Cancelled, $this->voyage->fresh()->status);
        $this->assertSoftDeleted($this->booking);
    }

    public function test_staff_are_told_when_the_seat_was_sold_again(): void
    {
        $this->trip->product->update(['capacity' => 2]);
        app(CancelPublicBookingAction::class)->cancelBooking($this->booking, 'booking');
        $this->booking($this->trip, tickets: 2);

        $this->upload($this->boarding($this->booking->bookingTickets->first()))
            ->assertJsonPath('results.1.warnings', [self::CANCELLED, self::OVER_CAPACITY]);

        $this->assertSame(3, TripSeatOccupancy::forTrip($this->trip->getKey()));
    }

    public function test_cancelled_booking_of_another_program_cannot_board(): void
    {
        $this->booking = $this->booking(Trip::factory()->create(), tickets: 1);
        $this->booking->delete();

        $this->upload($this->boarding($this->booking->bookingTickets->first()))
            ->assertJsonPath('results.*.status', ['rejected', 'rejected']);

        $this->assertDatabaseEmpty('check_ins');
        $this->assertDatabaseEmpty('passengers');
    }

    public function test_non_member_cannot_board_a_cancelled_booking(): void
    {
        $this->booking->delete();

        $this->upload($this->boarding($this->booking->bookingTickets->first()), User::factory()->create())
            ->assertJsonPath('results.*.status', ['rejected', 'rejected']);

        $this->assertDatabaseEmpty('check_ins');
        $this->assertDatabaseEmpty('passengers');
    }

    public function test_change_to_a_ticket_of_a_cancelled_booking_is_refused_but_giving_its_seat_away_is_not(): void
    {
        $ticket = $this->booking->bookingTickets->first();
        $this->booking->delete();

        $this->upload([
            $this->entry('PATCH', 'booking_tickets', $ticket->getKey(), ['name' => 'Someone Else']),
            $this->entry('PATCH', 'booking_tickets', $ticket->getKey(), ['released_at' => now()->toIso8601String()]),
        ])
            ->assertJsonPath('results.*.status', ['rejected', 'applied'])
            ->assertJsonPath('results.0.errors.booking', ['This booking has been cancelled and cannot be modified.']);

        $this->assertSame($ticket->name, $ticket->fresh()->name);
    }

    /**
     * One guest is on the first manifest. The booking kept both of its seats on the new trip, and both of
     * its tickets can board there.
     */
    private function assertBoardedWithoutBooking(Trip $newTrip): void
    {
        $passenger = Passenger::query()->sole();
        $this->assertSame($this->voyage->getKey(), $passenger->voyage_id);
        $this->assertNull($passenger->booking_id);
        $this->assertNull($passenger->booking_ticket_id);
        $this->assertNull($passenger->check_in_id);
        $this->assertSame($newTrip->getKey(), $this->booking->fresh()->trip_id);
        $this->assertSame(1, TripSeatOccupancy::forTrip($this->trip->getKey()));
        $this->assertSame(2, TripSeatOccupancy::forTrip($newTrip->getKey()));

        $newVoyage = Voyage::factory()->forTrip($newTrip)->create(['status' => VoyageStatus::Ready]);
        foreach ($this->booking->bookingTickets as $ticket) {
            $this->upload($this->boarding($ticket, $newVoyage))
                ->assertJsonPath('results.*.status', ['applied', 'applied'])
                ->assertJsonPath('results.*.warnings', [null, null]);
        }
        $this->assertSame(2, $newVoyage->passengers()->whereNotNull('booking_ticket_id')->count());
        $this->assertSame($newVoyage->getKey(), CheckIn::query()->sole()->voyage_id);
    }

    private function trip(): Trip
    {
        $trip = Trip::factory()->withWaterRoute()->forProgram($this->program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $trip->product->update(['capacity' => 10]);

        return $trip;
    }

    private function booking(Trip $trip, int $tickets): Booking
    {
        $booking = Booking::factory()->forTrip($trip)->create();
        BookingTicket::factory()->count($tickets)->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $this->ticketType->getKey(),
        ]);

        return $booking->load('bookingTickets');
    }

    /**
     * What the control panel sends to board one ticket.
     *
     * @return array{array<string, mixed>, array<string, mixed>}
     */
    private function boarding(BookingTicket $ticket, ?Voyage $voyage = null): array
    {
        $voyageId = ($voyage ?? $this->voyage)->getKey();

        return [
            $this->entry('PUT', 'check_ins', $ticket->booking_id, [
                'booking_id' => $ticket->booking_id,
                'voyage_id' => $voyageId,
            ]),
            $this->entry('PUT', 'passengers', (string) Str::ulid(), [
                'voyage_id' => $voyageId,
                'name' => $ticket->name,
                'booking_id' => $ticket->booking_id,
                'booking_ticket_id' => $ticket->getKey(),
                'check_in_id' => $ticket->booking_id,
            ]),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function cancellationByStaff(): array
    {
        return $this->entry('PATCH', 'bookings', $this->booking->getKey(), ['deleted_at' => now()->toIso8601String()]);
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
    private function upload(array $crud, ?User $user = null): TestResponse
    {
        return $this->actingAs($user ?? $this->staff)
            ->postJson('/api/powersync/upload', ['crud' => $crud])
            ->assertOk()
            ->assertJsonCount(count($crud), 'results');
    }
}
