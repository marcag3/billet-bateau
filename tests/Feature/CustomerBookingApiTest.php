<?php

namespace Tests\Feature;

use App\Enums\BookingCancelledBy;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\CheckIn;
use App\Models\Customer;
use App\Models\CustomerLink;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\BookingCancellationNotification;
use App\Notifications\BookingConfirmationNotification;
use App\Notifications\BookingDepartureReminderNotification;
use App\Notifications\BookingModifiedNotification;
use App\Support\Trips\TripSeatOccupancy;
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class CustomerBookingApiTest extends TestCase
{
    use RefreshDatabase;

    private const string EMAIL = 'alex@example.com';

    public function test_lists_the_bookings_made_with_the_verified_address(): void
    {
        $program = $this->program();
        $past = $this->booking($this->trip($program, now()->subDay()));
        $upcoming = $this->booking($this->trip($program, now()->addDay()), ['contact_email' => 'Alex@Example.com']);
        $cancelled = $this->booking($this->trip($program, now()->addDays(2)));
        $cancelled->delete();
        $this->booking($this->trip($program), ['contact_email' => 'someone-else@example.com']);
        $this->signIn();

        $response = $this->getJson('/api/customer/bookings')->assertOk()->assertJsonCount(3, 'data');

        $this->assertSame(
            [
                [$past->getKey(), 'past', 'past_departure'],
                [$upcoming->getKey(), 'upcoming', null],
                [$cancelled->getKey(), 'cancelled', 'cancelled'],
            ],
            array_map(
                static fn (array $booking): array => [$booking['summary']['id'], $booking['status'], $booking['block_reason']],
                $response->json('data'),
            ),
        );
    }

    public function test_reads_all_the_bookings_at_once(): void
    {
        foreach ([now()->subDay(), now()->addDay(), now()->addWeek()] as $departure) {
            $this->booking($this->trip($this->program(), $departure));
        }
        $this->booking($this->trip($this->program()))->delete();
        $this->booking($this->trip($this->program()), ['confirmation_expires_at' => now()->addMinutes(10)]);
        $this->booking($this->trip($this->program()), ['confirmation_expires_at' => now()->addMinutes(10)]);
        $this->signIn();
        DB::enableQueryLog();

        $this->getJson('/api/customer/bookings')->assertOk()->assertJsonCount(6, 'data');

        // The bookings, those on hold, then the trips, products, boat types, voyages, check-ins, passengers, tickets, their types and the programs.
        $this->assertLessThanOrEqual(11, count(DB::getRawQueryLog()));
    }

    public function test_lists_a_booking_on_hold_until_its_time_to_confirm_has_passed(): void
    {
        $this->freezeSecond();
        $trip = $this->trip($this->program());
        $onHold = $this->booking($trip, ['confirmation_expires_at' => now()->addMinutes(10)]);
        $this->booking($trip, ['confirmation_expires_at' => now()->addMinutes(10)])->delete();
        $this->booking($trip, ['confirmation_expires_at' => now()->addMinutes(10), 'contact_email' => 'someone-else@example.com']);
        $this->booking($trip, ['confirmation_expires_at' => now()]);
        $departed = $this->trip($trip->program);
        Voyage::factory()->forTrip($departed)->create(['status' => VoyageStatus::Underway]);
        $this->booking($departed, ['confirmation_expires_at' => now()->addMinutes(10)]);
        $this->signIn();

        $this->getJson('/api/customer/bookings')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.summary.id', $onHold->getKey())
            ->assertJsonPath('data.0.status', 'pending')
            ->assertJsonPath('data.0.confirmation_expires_at', now()->addMinutes(10)->toIso8601String());
    }

    public function test_confirms_a_booking_on_hold_once(): void
    {
        Notification::fake();
        $booking = $this->booking($this->trip($this->program()), ['confirmation_expires_at' => now()->addMinutes(10)]);
        $emailedLink = $this->emailedLink($booking);
        $customer = $this->signIn();
        $url = "/api/customer/bookings/{$booking->getKey()}/confirm";

        $this->postJson($url)->assertNoContent();
        $this->postJson($url)->assertNoContent();

        $this->assertTrue($booking->refresh()->isConfirmed());
        $this->assertSame($customer->getKey(), $booking->customer_id);
        Notification::assertSentOnDemandTimes(BookingConfirmationNotification::class, 1);
        $this->getJson('/api/customer/bookings')->assertJsonPath('data.0.status', 'upcoming');
        $this->postJson('/api/customer/link/preview', ['token' => $emailedLink])->assertJsonPath('reason', 'already_confirmed');
    }

    /**
     * @param  Closure(Booking): mixed  $change
     */
    #[DataProvider('holdsThatEnded')]
    public function test_refuses_to_confirm_a_hold_that_ended_and_says_why(Closure $change, string $message): void
    {
        Notification::fake();
        $booking = $this->booking($this->trip($this->program()), ['confirmation_expires_at' => now()->addMinutes(10)]);
        $change($booking);
        $this->signIn();

        $this->postJson("/api/customer/bookings/{$booking->getKey()}/confirm")
            ->assertUnprocessable()
            ->assertJsonPath('message', $message);

        $this->assertFalse(Booking::withTrashed()->findOrFail($booking->getKey())->isConfirmed());
        Notification::assertNothingSent();
    }

    /**
     * @return array<string, array{Closure(Booking): mixed, string}>
     */
    public static function holdsThatEnded(): array
    {
        return [
            'expired, with seats left' => [
                static fn (Booking $booking) => $booking->update(['confirmation_expires_at' => now()]),
                'The time to confirm has passed and your seats were released. You can book again.',
            ],
            'cancelled' => [
                static fn (Booking $booking) => $booking->delete(),
                'This booking was cancelled. You can book again.',
            ],
            'departed early' => [
                static fn (Booking $booking) => Voyage::factory()->forTrip($booking->trip)->create(['status' => VoyageStatus::Underway]),
                'This trip has already departed. You can book another one.',
            ],
        ];
    }

    public function test_cancels_a_booking_on_hold_without_an_email_and_frees_its_seats(): void
    {
        Notification::fake();
        config(['bookings.max_active_per_customer' => 1]);
        $trip = $this->trip($this->program(), capacity: 2);
        $booking = $this->booking($trip, ['confirmation_expires_at' => now()->addMinutes(10)]);
        $emailedLink = $this->emailedLink($booking);
        $this->signIn();

        $this->deleteJson("/api/customer/bookings/{$booking->getKey()}")->assertNoContent();

        $this->assertSame(BookingCancelledBy::Customer, Booking::onlyTrashed()->findOrFail($booking->getKey())->cancelled_by);
        $this->assertSame(0, TripSeatOccupancy::forTrip($trip->getKey()));
        $this->assertSame(0, Booking::query()->activeForEmail(self::EMAIL)->count());
        Notification::assertNothingSent();
        $this->getJson('/api/customer/bookings')->assertJsonCount(0, 'data');
        $this->postJson('/api/customer/link/preview', ['token' => $emailedLink])->assertJsonPath('reason', 'invalid');
    }

    /**
     * @param  Closure(string, string): array{string, string, array<string, mixed>}  $request
     */
    #[DataProvider('changesOfAConfirmedBooking')]
    public function test_a_booking_on_hold_cannot_be_changed(Closure $request): void
    {
        $booking = $this->booking($this->trip($this->program()), ['confirmation_expires_at' => now()->addMinutes(10)]);
        [$method, $path, $payload] = $request($this->ticketTypeId($booking), $this->trip($booking->program)->getKey());
        $this->signIn();

        $this->json($method, "/api/customer/bookings/{$booking->getKey()}{$path}", $payload)->assertNotFound();

        $this->assertUnchanged($booking);
    }

    /**
     * @return array<string, array{Closure(string, string): array{string, string, array<string, mixed>}}>
     */
    public static function changesOfAConfirmedBooking(): array
    {
        return Arr::only(self::bookingRequests(), ['trips', 'change of trip', 'fewer seats']);
    }

    public function test_a_booking_follows_its_address_when_staff_correct_it(): void
    {
        $previous = $this->signIn();
        $booking = $this->booking($this->trip($this->program()), ['customer_id' => $previous->getKey()]);
        $booking->update(['contact_email' => 'sam@example.com']);

        $this->getJson('/api/customer/bookings')->assertJsonCount(0, 'data');
        $this->deleteJson("/api/customer/bookings/{$booking->getKey()}")->assertNotFound();

        $this->signIn('sam@example.com');
        $this->getJson('/api/customer/bookings')->assertJsonPath('data.0.summary.id', $booking->getKey());
    }

    public function test_exposes_nothing_internal(): void
    {
        $booking = $this->booking($this->trip($this->program()), [
            'cancel_token' => 'secret-token',
            'cancel_token_hash' => hash('sha256', 'secret-token'),
            'contact_phone' => '514 555-0100',
        ]);
        $this->signIn();

        $data = $this->getJson('/api/customer/bookings')->assertOk()->json('data.0');

        $this->assertSame(['status', 'block_reason', 'confirmation_expires_at', 'summary', 'ticket_types', 'ticket_quantities', 'ticket_prices', 'total', 'min_tickets'], array_keys($data));
        $this->assertSame([
            'id', 'program_name', 'program_slug', 'contact_name', 'departure_at', 'timezone', 'ticket_summary',
            'product_name', 'product_description', 'product_banner_url', 'boat_type_banner_url',
            'address', 'map_url', 'attendance_confirmed',
        ], array_keys($data['summary']));
        $this->assertSame([$this->ticketTypeId($booking) => 2], $data['ticket_quantities']);
    }

    /**
     * @param  Closure(string, string): array{string, string, array<string, mixed>}  $request
     */
    #[DataProvider('bookingRequests')]
    public function test_a_booking_of_someone_else_is_not_found(Closure $request): void
    {
        $booking = $this->booking($this->trip($this->program()));
        [$method, $path, $payload] = $request($this->ticketTypeId($booking), $this->trip($booking->program)->getKey());
        $this->signIn('intruder@example.com');

        $refused = $this->json($method, "/api/customer/bookings/{$booking->getKey()}{$path}", $payload)->assertNotFound();
        $missing = $this->json($method, '/api/customer/bookings/'.strtolower((string) Str::ulid()).$path, $payload)->assertNotFound();

        $this->assertSame($missing->json('message'), $refused->json('message'));
        $this->assertUnchanged($booking);
    }

    /**
     * @param  Closure(string, string): array{string, string, array<string, mixed>}  $request
     */
    #[DataProvider('bookingRequests')]
    public function test_staff_without_a_customer_session_are_refused(Closure $request): void
    {
        $booking = $this->booking($this->trip($this->program()));
        [$method, $path, $payload] = $request($this->ticketTypeId($booking), $this->trip($booking->program)->getKey());
        // Same address, and manager of the program: neither counts.
        $staff = User::factory()->create(['email' => self::EMAIL]);
        $booking->program->users()->attach($staff);
        Auth::guard('web')->login($staff);

        $this->json($method, "/api/customer/bookings/{$booking->getKey()}{$path}", $payload)->assertUnauthorized();
        $this->json($method, '/api/customer/bookings/'.strtolower((string) Str::ulid()).$path, $payload)->assertUnauthorized();
        $this->getJson('/api/customer/bookings')->assertUnauthorized();

        $this->assertUnchanged($booking);
    }

    /**
     * @return array<string, array{Closure(string, string): array{string, string, array<string, mixed>}}>
     */
    public static function bookingRequests(): array
    {
        return [
            'trips' => [static fn (string $typeId, string $tripId): array => ['GET', '/trips', []]],
            'change of trip' => [static fn (string $typeId, string $tripId): array => ['PATCH', '/trip', ['trip_id' => $tripId]]],
            'fewer seats' => [static fn (string $typeId, string $tripId): array => ['PATCH', '/tickets', ['ticket_quantities' => [$typeId => 1]]]],
            'cancellation' => [static fn (string $typeId, string $tripId): array => ['DELETE', '', []]],
            'confirmation' => [static fn (string $typeId, string $tripId): array => ['POST', '/confirm', []]],
        ];
    }

    /**
     * @param  Closure(Booking): mixed  $block
     */
    #[DataProvider('blockedBookings')]
    public function test_nothing_changes_once_the_booking_is_blocked(Closure $block, string $reason): void
    {
        Notification::fake();
        $booking = $this->booking($this->trip($this->program()));
        $otherTrip = $this->trip($booking->program);
        $block($booking);
        $this->signIn();
        $url = "/api/customer/bookings/{$booking->getKey()}";

        $this->assertContains($reason, $this->getJson('/api/customer/bookings')->json('data.*.block_reason'));
        $this->getJson("{$url}/trips")->assertJsonValidationErrors('booking');
        $this->patchJson("{$url}/trip", ['trip_id' => $otherTrip->getKey()])->assertJsonValidationErrors('booking');
        $this->patchJson("{$url}/tickets", ['ticket_quantities' => [$this->ticketTypeId($booking) => 1]])->assertJsonValidationErrors('booking');
        $this->deleteJson($url)->assertJsonValidationErrors('booking');

        $this->assertUnchanged($booking);
        Notification::assertNothingSent();
    }

    /**
     * @return array<string, array{Closure(Booking): mixed, string}>
     */
    public static function blockedBookings(): array
    {
        $voyage = static fn (Booking $booking, VoyageStatus $status): Voyage => Voyage::factory()
            ->forTrip($booking->trip)
            ->create(['status' => $status]);

        return [
            'departure time passed' => [static fn (Booking $booking) => $booking->trip->update(['scheduled_departure_at' => now()->subMinute()]), 'past_departure'],
            'checked in' => [static fn (Booking $booking) => CheckIn::factory()->forBookingAndVoyage($booking, $voyage($booking, VoyageStatus::Draft))->create(), 'checked_in'],
            'someone on the manifest' => [static fn (Booking $booking) => Passenger::factory()->forVoyage($voyage($booking, VoyageStatus::Draft))->create(['booking_id' => $booking->getKey()]), 'checked_in'],
            'one seat given away' => [static fn (Booking $booking) => $booking->bookingTickets()->first()->update(['released_at' => now()]), 'seat_released'],
            'underway' => [static fn (Booking $booking) => $voyage($booking, VoyageStatus::Underway), 'voyage_started'],
            'completed' => [static fn (Booking $booking) => $voyage($booking, VoyageStatus::Completed), 'voyage_started'],
            'trip cancelled' => [static fn (Booking $booking) => $voyage($booking, VoyageStatus::Cancelled), 'voyage_started'],
        ];
    }

    public function test_cancels_as_the_customer_and_sends_the_email(): void
    {
        Notification::fake();
        $this->freezeSecond();
        $booking = $this->booking($this->trip($this->program()));
        $this->signIn();

        $this->deleteJson("/api/customer/bookings/{$booking->getKey()}")->assertNoContent();

        $booking = Booking::onlyTrashed()->findOrFail($booking->getKey());
        $this->assertSame(BookingCancelledBy::Customer, $booking->cancelled_by);
        $this->assertTrue($booking->deleted_at->equalTo(now()));
        $this->assertSame(2, $booking->bookingTickets()->count());
        Notification::assertSentOnDemandTimes(BookingCancellationNotification::class, 1);
        $this->deleteJson("/api/customer/bookings/{$booking->getKey()}")->assertNotFound();
    }

    public function test_removes_seats_of_the_chosen_type(): void
    {
        Notification::fake();
        $program = $this->program();
        $adult = $this->ticketType($program);
        $child = $this->ticketType($program);
        $booking = $this->booking($this->trip($program), type: $adult);
        $signed = $this->ticket($booking, $child, ['waiver_confirmation_id' => 'signed']);
        $this->ticket($booking, $child);
        $this->signIn();

        $this->patchJson("/api/customer/bookings/{$booking->getKey()}/tickets", [
            'ticket_quantities' => [$child->getKey() => 1],
        ])->assertNoContent();

        $this->assertSame(2, $booking->bookingTickets()->whereBelongsTo($adult)->count());
        $this->assertSame([$signed->getKey()], $booking->bookingTickets()->whereBelongsTo($child)->pluck('id')->all());
        Notification::assertSentOnDemandTimes(BookingModifiedNotification::class, 1);
        Notification::assertSentOnDemand(
            BookingModifiedNotification::class,
            static fn (BookingModifiedNotification $notification): bool => $notification->before?->quantities
                == [$adult->getKey() => 2, $child->getKey() => 2],
        );
    }

    /**
     * @param  Closure(string, string): array<string, int>  $quantities
     */
    #[DataProvider('refusedQuantities')]
    public function test_refuses_quantities_that_do_not_reduce_the_booking(Closure $quantities, string $message): void
    {
        Notification::fake();
        $program = $this->program();
        $adult = $this->ticketType($program, ['title' => 'Adult', 'min_per_purchase' => 2]);
        $child = $this->ticketType($program, [
            'title' => 'Child',
            'depends_on_ticket_type_id' => $adult->getKey(),
            'max_per_reference_ticket' => 1,
        ]);
        $booking = $this->booking($this->trip($program), type: $adult);
        $this->ticket($booking, $child);
        $this->signIn();

        $this->patchJson("/api/customer/bookings/{$booking->getKey()}/tickets", [
            'ticket_quantities' => $quantities($adult->getKey(), $child->getKey()),
        ])->assertUnprocessable()->assertJsonPath('message', $message);

        $this->assertSame(3, $booking->bookingTickets()->count());
        Notification::assertNothingSent();
    }

    /**
     * @return array<string, array{Closure(string, string): array<string, int>, string}>
     */
    public static function refusedQuantities(): array
    {
        return [
            'more seats' => [static fn (string $adult, string $child): array => [$child => 2], 'You can only remove seats from this booking.'],
            'a type the booking does not have' => [static fn (): array => [strtolower((string) Str::ulid()) => 1], 'You can only remove seats from this booking.'],
            'no seat left' => [static fn (string $adult, string $child): array => [$adult => 0, $child => 0], 'Keep at least one seat, or cancel the booking.'],
            'below the minimum of the type' => [static fn (string $adult): array => [$adult => 1], 'You must select at least 2 tickets for Adult.'],
            'a child without an adult' => [static fn (string $adult): array => [$adult => 0], 'Select at least one Adult ticket before adding Child tickets.'],
        ];
    }

    public function test_offers_the_other_public_trips_with_enough_seats(): void
    {
        $program = $this->program();
        $booking = $this->booking($this->trip($program));
        $offered = $this->trip($program, capacity: 2);
        $this->trip($program, capacity: 1);
        $this->trip($program, now()->subHour());
        Voyage::factory()->forTrip($this->trip($program))->create(['status' => VoyageStatus::Ready]);
        $this->trip($this->program());
        $this->signIn();

        $this->getJson("/api/customer/bookings/{$booking->getKey()}/trips")
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $offered->getKey());
    }

    public function test_moves_to_another_trip_even_at_the_limit_of_active_bookings(): void
    {
        Notification::fake();
        config(['bookings.max_active_per_customer' => 1]);
        $program = $this->program();
        $token = Str::random(64);
        $trip = $this->trip($program);
        $booking = $this->booking($trip, ['cancel_token_hash' => hash('sha256', $token)]);
        $newTrip = $this->trip($program, now()->addWeeks(2), capacity: 2);
        $this->signIn();
        $url = "/api/customer/bookings/{$booking->getKey()}/trip";

        $this->patchJson($url, ['trip_id' => $newTrip->getKey()])->assertNoContent();
        // Sent twice: nothing more happens.
        $this->patchJson($url, ['trip_id' => $newTrip->getKey()])->assertNoContent();

        $this->assertSame($newTrip->getKey(), $booking->refresh()->trip_id);
        Notification::assertSentOnDemandTimes(BookingModifiedNotification::class, 1);
        Notification::assertSentOnDemand(
            BookingModifiedNotification::class,
            static fn (BookingModifiedNotification $notification): bool => $notification->before?->departure
                ?->equalTo($trip->refresh()->scheduled_departure_at) === true,
        );

        // The cancellation link of the first email still works.
        $this->postJson("/api/public/bookings/cancel/{$token}")->assertOk();
        $this->assertSoftDeleted($booking);
    }

    public function test_reminders_follow_the_new_departure(): void
    {
        $this->travelTo('2026-07-01 12:00:00');
        Notification::fake();
        $program = $this->program();
        $booking = $this->booking($this->trip($program, now()->addDay()), [
            'cancel_token_hash' => hash('sha256', 'token'),
            'early_reminder_sent_at' => now()->subDay(),
            'attendance_confirmed_at' => now()->subHour(),
        ]);
        $newTrip = $this->trip($program, now()->addDays(10));
        $this->signIn();

        $this->patchJson("/api/customer/bookings/{$booking->getKey()}/trip", ['trip_id' => $newTrip->getKey()])->assertNoContent();

        $this->assertNull($booking->refresh()->attendance_confirmed_at);

        $this->travelTo('2026-07-02 11:30:00');
        $this->artisan('bookings:send-departure-reminders')->assertSuccessful();
        Notification::assertSentOnDemandTimes(BookingDepartureReminderNotification::class, 0);

        $this->travelTo('2026-07-09 13:00:00');
        $this->artisan('bookings:send-departure-reminders')->assertSuccessful();
        $this->artisan('bookings:send-departure-reminders')->assertSuccessful();
        Notification::assertSentOnDemandTimes(BookingDepartureReminderNotification::class, 1);
    }

    /**
     * @param  Closure(self, Program): Trip  $target
     */
    #[DataProvider('refusedTrips')]
    public function test_a_refused_move_keeps_the_original_seats(Closure $target): void
    {
        Notification::fake();
        $program = $this->program();
        $booking = $this->booking($this->trip($program), ['attendance_confirmed_at' => now()]);
        $trip = $target($this, $program);
        $this->signIn();

        $this->patchJson("/api/customer/bookings/{$booking->getKey()}/trip", ['trip_id' => $trip->getKey()])
            ->assertJsonValidationErrors('trip_id');

        $this->assertUnchanged($booking);
        $this->assertNotNull($booking->refresh()->attendance_confirmed_at);
        Notification::assertNothingSent();
    }

    /**
     * @return array<string, array{Closure(self, Program): Trip}>
     */
    public static function refusedTrips(): array
    {
        return [
            'not enough seats' => [static fn (self $test, Program $program): Trip => $test->trip($program, capacity: 1)],
            'departed' => [static fn (self $test, Program $program): Trip => $test->trip($program, now()->subMinute())],
            'closed by staff' => [static function (self $test, Program $program): Trip {
                $trip = $test->trip($program);
                Voyage::factory()->forTrip($trip)->create(['status' => VoyageStatus::Ready]);

                return $trip;
            }],
            'of another program' => [static fn (self $test): Trip => $test->trip($test->program())],
            'of a program closed to the public' => [static function (self $test, Program $program): Trip {
                $program->update(['is_active' => false]);

                return $test->trip($program);
            }],
        ];
    }

    public function test_only_offers_trips_whose_constraints_the_booking_meets(): void
    {
        Notification::fake();
        $program = $this->program();
        $booking = $this->booking($this->trip($program));
        $typeId = $this->ticketTypeId($booking);
        $offered = $this->constrainedTrip($program, [$typeId], min: 2, max: 2);
        $refused = [
            'Tickets per booking on this trip: at least 3.' => $this->constrainedTrip($program, [$typeId], min: 3),
            'Tickets per booking on this trip: at most 1.' => $this->constrainedTrip($program, [$typeId], max: 1),
            'This trip does not accept Adult tickets.' => $this->constrainedTrip($program, [strtolower((string) Str::ulid())]),
        ];
        $booking->bookingTickets()->first()->ticketType->update(['title' => 'Adult']);
        $this->signIn();

        $this->getJson("/api/customer/bookings/{$booking->getKey()}/trips")
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $offered->getKey());

        $url = "/api/customer/bookings/{$booking->getKey()}/trip";
        foreach ($refused as $message => $trip) {
            $this->patchJson($url, ['trip_id' => $trip->getKey()])->assertJsonPath('errors.trip_id.0', $message);
        }
        $this->assertUnchanged($booking);

        $this->patchJson($url, ['trip_id' => $offered->getKey()])->assertNoContent();
    }

    public function test_seats_cannot_be_removed_below_the_minimum_of_the_trip_but_the_booking_can_be_cancelled(): void
    {
        Notification::fake();
        $program = $this->program();
        $type = $this->ticketType($program);
        $booking = $this->booking($this->constrainedTrip($program, [$type->getKey()], min: 2), type: $type);
        $this->signIn();

        $this->getJson('/api/customer/bookings')->assertJsonPath('data.0.min_tickets', 2);
        $this->patchJson("/api/customer/bookings/{$booking->getKey()}/tickets", ['ticket_quantities' => [$type->getKey() => 1]])
            ->assertJsonPath('errors.ticket_quantities.0', 'Tickets per booking on this trip: at least 2.');
        $this->assertUnchanged($booking);

        $this->deleteJson("/api/customer/bookings/{$booking->getKey()}")->assertNoContent();
        $this->assertSoftDeleted($booking);
    }

    #[DataProvider('constraintsAlreadyBroken')]
    public function test_a_booking_that_staff_made_outside_the_constraints_can_still_lose_seats(int $min, ?int $max, bool $isTypeAllowed): void
    {
        Notification::fake();
        $program = $this->program();
        $type = $this->ticketType($program);
        $allowed = $isTypeAllowed ? $type : $this->ticketType($program);
        $booking = $this->booking($this->constrainedTrip($program, [$allowed->getKey()], $min, $max), type: $type);
        $this->ticket($booking, $type);
        $this->signIn();

        $this->getJson('/api/customer/bookings')->assertJsonPath('data.0.min_tickets', $min > 3 ? 1 : $min);
        $this->patchJson("/api/customer/bookings/{$booking->getKey()}/tickets", ['ticket_quantities' => [$type->getKey() => 2]])
            ->assertNoContent();

        $this->assertSame(2, $booking->bookingTickets()->count());
    }

    /**
     * @return array<string, array{int, ?int, bool}>
     */
    public static function constraintsAlreadyBroken(): array
    {
        return [
            'below the minimum' => [4, null, true],
            'above the maximum, even after' => [1, 1, true],
            'of a type that is not allowed' => [1, null, false],
        ];
    }

    /**
     * @param  list<string>  $allowedTicketTypeIds
     */
    private function constrainedTrip(Program $program, array $allowedTicketTypeIds, int $min = 1, ?int $max = null): Trip
    {
        $trip = Trip::factory()->forProgram($program)->withTicketConstraints($allowedTicketTypeIds, $min, $max)
            ->create(['scheduled_departure_at' => now()->addWeek()]);
        $trip->product->update(['capacity' => 10]);

        return $trip;
    }

    private function signIn(string $email = self::EMAIL): Customer
    {
        $customer = Customer::factory()->create(['email' => $email]);
        // Not actingAs(): it would also make `customer` the default guard, which the application never does.
        Auth::guard('customer')->login($customer);

        return $customer;
    }

    /** The secret of the link in the email that asks to confirm the booking. */
    private function emailedLink(Booking $booking): string
    {
        return Str::after(CustomerLink::issueUrl($booking->contact_email, $booking->confirmation_expires_at, $booking), '#');
    }

    private function program(): Program
    {
        return Program::factory()->withOwner(User::factory()->create())->create([
            'is_active' => true,
            'end_date' => now()->addYear(),
        ]);
    }

    private function trip(Program $program, ?\DateTimeInterface $departure = null, int $capacity = 10): Trip
    {
        $trip = Trip::factory()->forProgram($program)->create(['scheduled_departure_at' => $departure ?? now()->addWeek()]);
        $trip->product->update(['capacity' => $capacity]);

        return $trip;
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function ticketType(Program $program, array $attributes = []): TicketType
    {
        return TicketType::factory()->forProgram($program)->create($attributes);
    }

    /**
     * A confirmed booking with two tickets.
     *
     * @param  array<string, mixed>  $attributes
     */
    private function booking(Trip $trip, array $attributes = [], ?TicketType $type = null): Booking
    {
        $booking = Booking::factory()->forTrip($trip)->create(['contact_email' => self::EMAIL, ...$attributes]);
        $type ??= $this->ticketType($trip->program);
        $this->ticket($booking, $type);
        $this->ticket($booking, $type);

        return $booking;
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function ticket(Booking $booking, TicketType $type, array $attributes = []): BookingTicket
    {
        return BookingTicket::factory()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $type->getKey(),
            ...$attributes,
        ]);
    }

    private function ticketTypeId(Booking $booking): string
    {
        return (string) $booking->bookingTickets()->value('ticket_type_id');
    }

    private function assertUnchanged(Booking $booking): void
    {
        $this->assertNotSoftDeleted($booking);
        $this->assertDatabaseHas('bookings', ['id' => $booking->getKey(), 'trip_id' => $booking->trip_id]);
        $this->assertSame(2, $booking->bookingTickets()->count());
    }
}
