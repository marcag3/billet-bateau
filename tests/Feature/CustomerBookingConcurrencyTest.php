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
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Support\Trips\TripSeatOccupancy;
use App\Support\Voyages\VoyageLifecycle;
use Closure;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use LogicException;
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

        // A cancellation that arrives just after the move is refused: the guest has to see the new trip first. The second
        // cancellation gets the answer of the first.
        $this->assertSame($succeeded[0] ? [true, false, false] : [false, true, true], $succeeded);
        $this->assertSame($succeeded[0], ! $booking->fresh()->trashed());
        $this->assertSame($succeeded[0] ? 1 : 0, TripSeatOccupancy::forTrip($newTrip->getKey()));
    }

    public function test_a_change_sent_again_while_the_first_is_running_gets_the_same_answer_and_one_email(): void
    {
        $cancelled = $this->booking($this->trip(capacity: 1));
        $moved = $this->booking($this->trip(capacity: 1));
        $newTrip = $this->trip(capacity: 1);

        $sent = $this->race([
            ...array_fill(0, 3, self::sendsEmail(self::cancel($cancelled))),
            ...array_fill(0, 3, self::sendsEmail(self::move($moved, $newTrip))),
        ]);

        $this->assertCount(1, array_filter(array_slice($sent, 0, 3)));
        $this->assertCount(1, array_filter(array_slice($sent, 3)));
        $this->assertTrue($cancelled->fresh()->trashed());
        $this->assertSame($newTrip->getKey(), $moved->fresh()->trip_id);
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

    public function test_a_guest_who_books_again_while_the_first_request_is_running_has_one_booking(): void
    {
        $guestToken = Str::random(64);
        // The guest changed everything between two tries: neither the trip nor the address makes the requests wait.
        $tries = array_map(fn (int $try): Closure => $this->book(
            $this->trip(capacity: 10),
            ['guest_token' => $guestToken, 'contact_email' => "alex{$try}@example.com"],
        ), range(1, 3));

        $this->assertSame([true, true, true], $this->race($tries));
        $this->assertDatabaseCount('bookings', 1);
    }

    public function test_a_sale_sent_again_while_its_first_upload_is_running_is_kept_once(): void
    {
        $trip = $this->trip(capacity: 1);
        $sale = $this->sell($trip, clientId: 'device');

        $this->assertSame([true, true, true], $this->race([$sale, $sale, $sale]));
        $this->assertSame(1, TripSeatOccupancy::forTrip($trip->getKey()));
    }

    public function test_the_same_upload_received_three_times_at_once_warns_staff_in_each_answer_and_is_followed_up_once(): void
    {
        $trip = $this->trip(capacity: 10);
        Voyage::factory()->forTrip($trip)->create(['status' => VoyageStatus::Cancelled]);
        $sale = $this->sell($trip, clientId: 'device', isWarned: true);

        $this->assertSame([true, true, true], $this->race([$sale, $sale, $sale]));

        $this->assertSame(1, Booking::withTrashed()->whereBelongsTo($trip)->count());
        $warnings = DB::table('upload_journal')->orderBy('op_id')->pluck('warnings')->map(static fn (?string $warnings): int => count(json_decode($warnings ?? '[]')));
        $this->assertSame([1, 0], $warnings->all());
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

    /**
     * Counts as refused when the change sends no email. A change that is really refused fails the test.
     */
    private static function sendsEmail(Closure $change): Closure
    {
        return static function () use ($change): void {
            Notification::fake();

            try {
                $change();
            } catch (ValidationException $exception) {
                throw new LogicException('Refused although it was done.', previous: $exception);
            }

            if (Notification::sentNotifications() === []) {
                throw ValidationException::withMessages(['email' => 'None.']);
            }
        };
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
     * @return list<array<string, mixed>>
     */
    private static function boarding(BookingTicket $ticket, string $voyageId): array
    {
        $bookingId = $ticket->booking_id;

        return [
            [
                'op' => 'PUT',
                'type' => 'passengers',
                'id' => (string) Str::ulid(),
                'data' => [
                    'voyage_id' => $voyageId,
                    'name' => 'Guest',
                    'booking_id' => $bookingId,
                    'booking_ticket_id' => $ticket->getKey(),
                ],
            ],
        ];
    }

    /**
     * Counts as refused when any entry is.
     *
     * @param  list<array<string, mixed>>  $crud
     */
    private static function uploadAll(array $crud, User $staff, ?string $clientId = null, bool $isWarned = false): Closure
    {
        $staffId = $staff->getKey();

        return static function () use ($crud, $staffId, $clientId, $isWarned): void {
            $results = ApplyPowerSyncUploadBatchAction::run(['client_id' => $clientId, 'crud' => $crud], $staffId)->results;

            if ($isWarned && $results[0]->warnings === null) {
                throw ValidationException::withMessages(['warnings' => 'None.']);
            }

            foreach ($results as $result) {
                if ($result->status !== PowerSyncUploadEntryStatus::Applied) {
                    throw ValidationException::withMessages($result->errors ?? []);
                }
            }
        };
    }

    /**
     * The upload of a device that sold one seat.
     */
    private function sell(Trip $trip, ?string $clientId = null, bool $isWarned = false): Closure
    {
        $bookingId = (string) Str::ulid();

        return self::uploadAll([
            [
                'op_id' => 1,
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
                'op_id' => 2,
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
        ], $this->staff, $clientId, $isWarned);
    }

    private static function cancelVoyage(Voyage $voyage): Closure
    {
        $voyageId = $voyage->getKey();

        return static fn () => app(VoyageLifecycle::class)->cancel(Voyage::query()->findOrFail($voyageId));
    }

    /**
     * @param  array<string, string>  $overrides
     */
    private function book(Trip $trip, array $overrides = []): Closure
    {
        $programId = $this->program->getKey();
        $payload = [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [$this->ticketType->getKey() => 1],
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'country' => 'CA',
            ...$overrides,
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
