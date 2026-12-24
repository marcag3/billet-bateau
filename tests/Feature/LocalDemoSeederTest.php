<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Support\Trips\TripSeatOccupancy;
use Database\Seeders\LocalDemoSeeder;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\TestCase;

class LocalDemoSeederTest extends TestCase
{
    use RefreshDatabase;

    public function test_seeds_an_account_that_manages_a_full_trip_leaving_in_five_minutes(): void
    {
        $this->freezeSecond();

        $this->seed(LocalDemoSeeder::class);

        $trip = $this->fullTrips()->with(['program', 'product'])->sole();
        $user = User::query()->where('email', LocalDemoSeeder::EMAIL)->sole();
        $this->assertTrue($trip->program->userCanManage($user->getKey()));
        $this->assertTrue($trip->scheduled_departure_at->equalTo(now()->addMinutes(5)));
        $this->assertSame($trip->product->capacity, TripSeatOccupancy::forTrip($trip->getKey()));
    }

    /**
     * @param  list<int>  $expectedSeats  Seats taken by trip, in the order of departure.
     */
    #[DataProvider('statesOfTheOtherTrips')]
    public function test_seeds_a_trip_in_each_state_with_the_seats_of_its_manifest(VoyageStatus $status, int $boats, array $expectedSeats, int $passengers): void
    {
        $this->seed(LocalDemoSeeder::class);

        $voyages = Voyage::query()
            ->where('status', $status)
            ->with('trip')
            ->withCount(['boats', 'guides', 'passengers'])
            ->get()
            ->sortBy('trip.scheduled_departure_at');
        $this->assertSame($voyages->modelKeys(), $voyages->pluck('trip_id')->all(), 'A departure has the id of its trip.');
        $this->assertSame($expectedSeats, $voyages->map(fn (Voyage $voyage): int => TripSeatOccupancy::forTrip($voyage->trip_id))->values()->all());
        $this->assertSame($passengers, $voyages->sum('passengers_count'));
        $this->assertSame($boats, $voyages->sum('boats_count'));
        $this->assertSame($boats, $voyages->sum('guides_count'));
    }

    /**
     * @return array<string, array{VoyageStatus, int, list<int>, int}>
     */
    public static function statesOfTheOtherTrips(): array
    {
        return [
            'boarding, then overbooked on a boat of 4' => [VoyageStatus::Ready, 0, [3, 5], 7],
            'on the water, with an absent guest' => [VoyageStatus::Underway, 1, [4], 3],
            'completed' => [VoyageStatus::Completed, 1, [3], 3],
            'cancelled' => [VoyageStatus::Cancelled, 0, [0], 0],
        ];
    }

    public function test_sends_no_email(): void
    {
        Mail::fake();
        Notification::fake();

        $this->seed(LocalDemoSeeder::class);

        Mail::assertNothingOutgoing();
        Notification::assertNothingSent();
        $this->assertSame(0, Booking::withTrashed()->whereNotNull('contact_email')->count(), 'A later action on the booking would send one.');
    }

    public function test_seeds_two_empty_trips_of_the_same_product_that_guests_can_book_online(): void
    {
        $this->freezeSecond();

        $this->seed(LocalDemoSeeder::class);

        $trips = $this->getJson(route('api.public.programs.booking-options', ['program' => LocalDemoSeeder::PROGRAM_SLUG]))
            ->assertOk()
            ->collect('data.trips')
            ->where('remaining_capacity', 4)
            ->values();
        $this->assertCount(2, $trips);
        $this->assertSame($trips[0]['product_id'], $trips[1]['product_id']);
        $this->assertTrue(now()->addHours(3)->equalTo($trips[0]['scheduled_departure_at']));
        $this->assertTrue(now()->addHours(24)->equalTo($trips[1]['scheduled_departure_at']));
    }

    public function test_running_again_moves_the_unused_trips_without_duplicates(): void
    {
        $this->seed(LocalDemoSeeder::class);
        $tables = ['users', 'programs', 'program_user', 'products', 'boats', 'boat_types', 'guides', 'water_routes', 'ticket_types', 'trips', 'bookings', 'booking_tickets', 'voyages', 'voyage_boat', 'voyage_guide', 'check_ins', 'passengers'];
        $countRows = fn (): array => array_map(fn (string $table): int => $this->app['db']->table($table)->count(), $tables);
        $rowsAfterFirstRun = $countRows();
        $passwordHash = User::query()->sole()->password;

        $this->travel(1)->hours();
        $this->freezeSecond();
        $this->seed(LocalDemoSeeder::class);

        $this->assertSame($rowsAfterFirstRun, $countRows());
        $this->assertSame($passwordHash, User::query()->sole()->password, 'A new hash signs the account out.');
        $this->assertEquals(
            [
                now()->subHours(3), now()->subMinutes(20), now()->addMinutes(5), now()->addMinutes(20),
                now()->addMinutes(40), now()->addHour(), now()->addHours(3), now()->addHours(24),
            ],
            Trip::query()->oldest('scheduled_departure_at')->pluck('scheduled_departure_at')->all(),
        );
        $completed = Voyage::query()->where('status', VoyageStatus::Completed)->sole();
        $this->assertEquals([now()->subHours(3), now()->subHours(2)], [$completed->started_at, $completed->arrived_at]);
        $this->assertEquals(now()->subMinutes(20), Voyage::query()->where('status', VoyageStatus::Underway)->sole()->started_at);
    }

    public function test_running_again_after_a_trial_adds_a_fresh_trip_and_keeps_the_used_one(): void
    {
        $this->seed(LocalDemoSeeder::class);
        $released = $this->fullTrips()->sole();
        BookingTicket::query()->whereRelation('booking', 'trip_id', $released->getKey())->firstOrFail()->update(['released_at' => now()]);

        $this->seed(LocalDemoSeeder::class);
        $boarding = $this->fullTrips()->whereKeyNot($released->getKey())->sole();
        Voyage::factory()->forTrip($boarding)->create(['status' => VoyageStatus::Ready]);

        $this->seed(LocalDemoSeeder::class);

        $this->assertModelExists($released);
        $this->assertModelExists($boarding);
        $this->assertSame(2, $this->fullTrips()->count());
    }

    public function test_running_again_replaces_a_trip_whose_departure_changed(): void
    {
        $this->seed(LocalDemoSeeder::class);
        $arrived = Voyage::query()->where('status', VoyageStatus::Underway)->sole();
        $arrived->update(['status' => VoyageStatus::Completed, 'arrived_at' => now()]);
        $undone = Voyage::query()->where('status', VoyageStatus::Ready)->has('passengers', '=', 2)->sole();
        $undone->passengers()->firstOrFail()->delete();

        $this->seed(LocalDemoSeeder::class);

        $this->assertSame(1, $undone->passengers()->count());
        $this->assertSame(VoyageStatus::Completed, $arrived->refresh()->status);
        $this->assertDatabaseCount('voyages', 7);
        $this->assertDatabaseCount('trips', 10);
    }

    public function test_running_again_replaces_an_empty_trip_that_got_a_booking_even_a_cancelled_one(): void
    {
        $this->freezeSecond();
        $this->seed(LocalDemoSeeder::class);
        [$booked, $stillEmpty] = Trip::query()->doesntHave('bookings')->doesntHave('voyages')->oldest('scheduled_departure_at')->get()->all();
        Booking::factory()->create(['program_id' => $booked->program_id, 'trip_id' => $booked->getKey()])->delete();
        $bookedDeparture = $booked->scheduled_departure_at;

        $this->travel(1)->hours();
        $this->seed(LocalDemoSeeder::class);

        $this->assertTrue($booked->refresh()->scheduled_departure_at->equalTo($bookedDeparture));
        $this->assertTrue($stillEmpty->refresh()->scheduled_departure_at->equalTo(now()->addHours(3)));
        $this->assertDatabaseCount('trips', 9);
    }

    #[DataProvider('forbiddenEnvironments')]
    public function test_refuses_to_run_outside_the_local_environment(string $environment): void
    {
        $this->app['env'] = $environment;

        try {
            (new LocalDemoSeeder)->run();
            $this->fail('The seeder ran.');
        } catch (RuntimeException $exception) {
            $this->assertStringContainsString('local environment', $exception->getMessage());
        }

        $this->assertSame(0, User::query()->count() + Program::query()->count());
    }

    /**
     * @return array<string, array{string}>
     */
    public static function forbiddenEnvironments(): array
    {
        return ['production' => ['production'], 'staging' => ['staging']];
    }

    /**
     * @return Builder<Trip>
     */
    private function fullTrips(): Builder
    {
        return Trip::query()->has('bookings')->doesntHave('voyages');
    }
}
