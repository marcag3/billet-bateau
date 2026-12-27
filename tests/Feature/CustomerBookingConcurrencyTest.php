<?php

namespace Tests\Feature;

use App\Actions\CancelPublicBookingAction;
use App\Actions\ChangeCustomerBookingTripAction;
use App\Actions\CreatePublicBookingAction;
use App\Actions\PowerSync\ApplyPowerSyncUploadBatchAction;
use App\Data\PowerSync\PowerSyncUploadEntryStatus;
use App\Data\Programs\PublicBookingStoreData;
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
use App\Support\Voyages\VoyageLifecycle;
use Closure;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Support\RunsSimultaneousRequests;
use Tests\TestCase;

class CustomerBookingConcurrencyTest extends TestCase
{
    use RunsSimultaneousRequests;

    private User $staff;

    private Program $program;

    private TicketType $ticketType;

    protected function setUp(): void
    {
        parent::setUp();

        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create([
            'is_active' => true,
            'end_date' => now()->addYear(),
        ]);
        $this->ticketType = TicketType::factory()->forProgram($this->program)->create();
    }

    public function test_only_one_guest_gets_the_last_seat_and_the_others_keep_theirs(): void
    {
        $lastSeat = $this->trip(capacity: 1);
        $bookings = array_map(fn (): Booking => $this->booking($this->trip(capacity: 1)), range(1, 3));

        $succeeded = $this->race([
            ...array_map(static fn (Booking $booking): Closure => self::move($booking, $lastSeat), $bookings),
            $this->book($lastSeat),
        ]);

        $this->assertCount(1, array_filter($succeeded));
        $this->assertSame(1, TripSeatOccupancy::forTrip($lastSeat->getKey()));

        foreach ($bookings as $index => $booking) {
            $expectedTripId = $succeeded[$index] ? $lastSeat->getKey() : $booking->trip_id;

            $this->assertSame($expectedTripId, $booking->fresh()->trip_id);
            $this->assertSame(1, TripSeatOccupancy::forTrip($expectedTripId));
        }
    }

    public function test_guests_exchanging_trips_do_not_block_each_other(): void
    {
        [$first, $second] = [$this->trip(capacity: 10), $this->trip(capacity: 10)];
        $fromFirst = array_map(fn (): Booking => $this->booking($first), range(1, 3));
        $fromSecond = array_map(fn (): Booking => $this->booking($second), range(1, 3));

        $succeeded = $this->race([
            ...array_map(static fn (Booking $booking): Closure => self::move($booking, $second), $fromFirst),
            ...array_map(static fn (Booking $booking): Closure => self::move($booking, $first), $fromSecond),
        ]);

        $this->assertSame(array_fill(0, 6, true), $succeeded);
        $this->assertSame([3, 3], [TripSeatOccupancy::forTrip($first->getKey()), TripSeatOccupancy::forTrip($second->getKey())]);
    }

    public function test_a_guest_who_moves_and_cancels_at_once_is_cancelled_once(): void
    {
        $booking = $this->booking($this->trip(capacity: 1));
        $newTrip = $this->trip(capacity: 1);

        $succeeded = $this->race([self::move($booking, $newTrip), self::cancel($booking), self::cancel($booking)]);

        // A cancellation that arrives just after the move is refused: the guest has to see the new trip first.
        $this->assertCount(1, array_filter($succeeded));
        $this->assertSame($succeeded[0], ! $booking->fresh()->trashed());
        $this->assertSame($succeeded[0] ? 1 : 0, TripSeatOccupancy::forTrip($newTrip->getKey()));
    }

    public function test_staff_cancelling_a_trip_leave_no_guest_on_it_and_cancel_nobody_else(): void
    {
        $cancelledTrip = $this->trip(capacity: 10);
        $voyage = Voyage::factory()->forTrip($cancelledTrip)->create();
        $otherTrip = $this->trip(capacity: 10);
        $arriving = $this->booking($otherTrip);
        $leaving = $this->booking($cancelledTrip);

        $this->race([
            self::move($arriving, $cancelledTrip),
            self::move($leaving, $otherTrip),
            self::cancelVoyage($voyage),
        ]);

        foreach ([$arriving, $leaving] as $booking) {
            $booking = $booking->fresh();
            $isOnCancelledTrip = $booking->trip_id === $cancelledTrip->getKey();

            $this->assertSame($isOnCancelledTrip, $booking->trashed());
            $this->assertSame($isOnCancelledTrip ? BookingCancelledBy::Staff : null, $booking->cancelled_by);
        }
    }

    public function test_a_sale_sent_again_while_its_first_upload_is_running_is_kept_once(): void
    {
        $trip = $this->trip(capacity: 1);
        $sale = $this->sell($trip);

        $this->assertSame([true, true, true], $this->race([$sale, $sale, $sale]));
        $this->assertSame(1, TripSeatOccupancy::forTrip($trip->getKey()));
    }

    public function test_sales_arriving_while_staff_cancel_the_trip_are_all_cancelled_with_it(): void
    {
        $trip = $this->trip(capacity: 10);
        $voyage = Voyage::factory()->forTrip($trip)->create();
        $movedBooking = $this->booking($this->trip(capacity: 10));

        $applied = $this->race([
            ...array_map(fn (): Closure => $this->sell($trip), range(1, 4)),
            self::uploadAll([[
                'op' => 'PATCH',
                'type' => 'bookings',
                'id' => $movedBooking->getKey(),
                'data' => ['trip_id' => $trip->getKey()],
            ]], $this->staff),
            self::cancelVoyage($voyage),
        ]);

        $this->assertSame(array_fill(0, 6, true), $applied);
        $bookings = Booking::withTrashed()->whereBelongsTo($trip)->withCount('bookingTickets')->get();
        $this->assertSame(array_fill(0, 5, $voyage->getKey()), $bookings->pluck('cancelled_by_voyage_id')->all());
        $this->assertSame(array_fill(0, 5, true), $bookings->map->trashed()->all());
        $this->assertSame(array_fill(0, 5, 1), $bookings->pluck('booking_tickets_count')->all());
    }

    public function test_guest_cancelling_while_staff_board_them_is_refused_or_reported(): void
    {
        $trip = $this->trip(capacity: 10);
        $voyage = Voyage::factory()->forTrip($trip)->create(['status' => VoyageStatus::Draft]);
        $bookings = array_map(fn (): Booking => $this->booking($trip), range(1, 4));

        $succeeded = $this->race([
            ...array_map(static fn (Booking $booking): Closure => self::cancel($booking), $bookings),
            ...array_map(fn (Booking $booking): Closure => self::boardWithWarning($booking, $voyage, $this->staff), $bookings),
        ]);

        foreach ($bookings as $index => $booking) {
            [$wasCancelled, $wasReported] = [$succeeded[$index], $succeeded[$index + 4]];

            $this->assertSame($wasCancelled, $booking->fresh()->trashed());
            $this->assertSame($wasCancelled, $wasReported);
            $this->assertSame(1, $booking->passengers()->count());
        }

        $this->assertSame(4, TripSeatOccupancy::forTrip($trip->getKey()));
    }

    public function test_two_devices_boarding_the_same_group_at_once_share_one_check_in(): void
    {
        $trip = $this->trip(capacity: 10);
        $voyage = Voyage::factory()->forTrip($trip)->create(['status' => VoyageStatus::Ready]);
        $booking = Booking::factory()->forTrip($trip)->create();
        $tickets = BookingTicket::factory()->count(2)->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $this->ticketType->getKey(),
        ]);

        $applied = $this->race([
            self::checkInAndBoard($tickets[0], $voyage, $this->staff),
            self::checkInAndBoard($tickets[1], $voyage, $this->staff),
        ]);

        $this->assertSame([true, true], $applied);
        $this->assertSame([$booking->getKey()], CheckIn::query()->pluck('id')->all());
        $this->assertEqualsCanonicalizing(
            $tickets->modelKeys(),
            Passenger::query()->where('check_in_id', $booking->getKey())->pluck('booking_ticket_id')->all(),
        );
        $this->assertDatabaseCount('passengers', 2);
    }

    public function test_a_cancelled_boarding_sent_again_while_another_device_boards_the_guest_leaves_them_their_check_in(): void
    {
        $trip = $this->trip(capacity: 1);
        $voyage = Voyage::factory()->forTrip($trip)->create(['status' => VoyageStatus::Ready]);
        $ticket = $this->booking($trip)->bookingTickets()->sole();
        $checkIn = CheckIn::factory()->forBookingAndVoyage($ticket->booking, $voyage)->create(['id' => $ticket->booking_id]);
        $board = self::checkInAndBoard($ticket, $voyage, $this->staff);
        $cancel = self::uploadAll([['op' => 'DELETE', 'type' => 'check_ins', 'id' => $checkIn->getKey()]], $this->staff);

        // The cancellation arrives while the passenger is written, but not committed yet.
        $applied = $this->race([
            static fn () => DB::transaction(static function () use ($board): void {
                $board();
                usleep(1_000_000);
            }),
            static function () use ($cancel): void {
                usleep(500_000);
                $cancel();
            },
        ]);

        $this->assertSame([true, true], $applied);
        $this->assertModelExists($checkIn);
        $this->assertSame($checkIn->getKey(), Passenger::query()->sole()->check_in_id);
    }

    #[DataProvider('idsOfTheSecondDeparture')]
    public function test_two_devices_creating_the_departure_of_a_trip_at_once_share_one(bool $sharesTheTripId): void
    {
        $trip = Trip::factory()->withWaterRoute()->forProgram($this->program)->create();
        $tickets = array_map(fn (): BookingTicket => $this->booking($trip)->bookingTickets()->sole(), range(1, 2));
        $voyageIds = [$trip->getKey(), $sharesTheTripId ? $trip->getKey() : (string) Str::ulid()];

        $applied = $this->race(array_map(fn (BookingTicket $ticket, string $voyageId): Closure => self::uploadAll([
            [
                'op' => 'PUT',
                'type' => 'voyages',
                'id' => $voyageId,
                'data' => [
                    'program_id' => $trip->program_id,
                    'trip_id' => $trip->getKey(),
                    'water_route_id' => $trip->product->water_route_id,
                    'status' => 'ready',
                ],
            ],
            ...self::boarding($ticket, $voyageId),
        ], $this->staff), $tickets, $voyageIds));

        $this->assertSame([true, true], $applied);
        $this->assertSame(2, Voyage::query()->sole()->passengers()->count());
    }

    /**
     * @return array<string, array{bool}>
     */
    public static function idsOfTheSecondDeparture(): array
    {
        return [
            'both up to date' => [true],
            'one not updated yet' => [false],
        ];
    }

    private static function move(Booking $booking, Trip $trip): Closure
    {
        // Every request read the booking before the others changed it.
        $booking = $booking->withoutRelations();
        $tripId = $trip->getKey();

        return static fn () => app(ChangeCustomerBookingTripAction::class)->handle($booking, $tripId);
    }

    private static function cancel(Booking $booking): Closure
    {
        $booking = $booking->withoutRelations();

        return static fn () => app(CancelPublicBookingAction::class)->cancelBooking($booking, 'booking');
    }

    /**
     * Counts as refused when the upload is accepted without a warning.
     */
    private static function boardWithWarning(Booking $booking, Voyage $voyage, User $staff): Closure
    {
        $staffId = $staff->getKey();
        $entry = [
            'op' => 'PUT',
            'type' => 'passengers',
            'id' => (string) Str::ulid(),
            'data' => ['voyage_id' => $voyage->getKey(), 'name' => 'Guest', 'booking_id' => $booking->getKey()],
        ];

        return static function () use ($entry, $staffId): void {
            if (ApplyPowerSyncUploadBatchAction::run(['crud' => [$entry]], $staffId)->results[0]->warnings === null) {
                throw ValidationException::withMessages(['warnings' => 'None.']);
            }
        };
    }

    /**
     * The upload of a device that boards one guest of a group.
     */
    private static function checkInAndBoard(BookingTicket $ticket, Voyage $voyage, User $staff): Closure
    {
        return self::uploadAll(self::boarding($ticket, $voyage->getKey()), $staff);
    }

    /**
     * @return list<array<string, mixed>>
     */
    private static function boarding(BookingTicket $ticket, string $voyageId): array
    {
        $bookingId = $ticket->booking_id;

        return [
            [
                'op' => 'PUT',
                'type' => 'check_ins',
                'id' => $bookingId,
                'data' => ['booking_id' => $bookingId, 'voyage_id' => $voyageId],
            ],
            [
                'op' => 'PUT',
                'type' => 'passengers',
                'id' => (string) Str::ulid(),
                'data' => [
                    'voyage_id' => $voyageId,
                    'name' => 'Guest',
                    'booking_id' => $bookingId,
                    'booking_ticket_id' => $ticket->getKey(),
                    'check_in_id' => $bookingId,
                ],
            ],
        ];
    }

    /**
     * Counts as refused when any entry is.
     *
     * @param  list<array<string, mixed>>  $crud
     */
    private static function uploadAll(array $crud, User $staff): Closure
    {
        $staffId = $staff->getKey();

        return static function () use ($crud, $staffId): void {
            foreach (ApplyPowerSyncUploadBatchAction::run(['crud' => $crud], $staffId)->results as $result) {
                if ($result->status !== PowerSyncUploadEntryStatus::Applied) {
                    throw ValidationException::withMessages($result->errors ?? []);
                }
            }
        };
    }

    /**
     * The upload of a device that sold one seat.
     */
    private function sell(Trip $trip): Closure
    {
        $bookingId = (string) Str::ulid();

        return self::uploadAll([
            [
                'op' => 'PUT',
                'type' => 'bookings',
                'id' => $bookingId,
                'data' => [
                    'program_id' => $trip->program_id,
                    'trip_id' => $trip->getKey(),
                    'contact_name' => 'Walk-in',
                ],
            ],
            [
                'op' => 'PUT',
                'type' => 'booking_tickets',
                'id' => (string) Str::ulid(),
                'data' => [
                    'booking_id' => $bookingId,
                    'ticket_type_id' => $this->ticketType->getKey(),
                    'name' => 'Walk-in',
                    'country' => 'CA',
                    'custom_fields' => [],
                ],
            ],
        ], $this->staff);
    }

    private static function cancelVoyage(Voyage $voyage): Closure
    {
        $voyageId = $voyage->getKey();

        return static fn () => app(VoyageLifecycle::class)->cancel(Voyage::query()->findOrFail($voyageId));
    }

    private function book(Trip $trip): Closure
    {
        $programId = $this->program->getKey();
        $payload = [
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [$this->ticketType->getKey() => 1],
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'country' => 'CA',
        ];

        return static fn () => app(CreatePublicBookingAction::class)->handle(
            Program::query()->findOrFail($programId),
            PublicBookingStoreData::from($payload),
        );
    }

    private function trip(int $capacity): Trip
    {
        $trip = Trip::factory()->forProgram($this->program)->create(['scheduled_departure_at' => now()->addWeek()]);
        $trip->product->update(['capacity' => $capacity]);

        return $trip;
    }

    private function booking(Trip $trip): Booking
    {
        $booking = Booking::factory()->forTrip($trip)->create();
        BookingTicket::factory()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $this->ticketType->getKey(),
        ]);

        return $booking;
    }
}
