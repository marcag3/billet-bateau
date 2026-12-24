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
use Illuminate\Foundation\Testing\RefreshDatabase;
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

        $trip = Trip::query()->with(['program', 'product'])->has('bookings')->sole();
        $user = User::query()->where('email', LocalDemoSeeder::EMAIL)->sole();
        $this->assertTrue($trip->program->userCanManage($user->getKey()));
        $this->assertTrue($trip->scheduled_departure_at->equalTo(now()->addMinutes(5)));
        $this->assertSame($trip->product->capacity, TripSeatOccupancy::forTrip($trip->getKey()));
        $this->assertDatabaseEmpty('passengers');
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
        $tables = ['users', 'programs', 'program_user', 'products', 'boats', 'boat_types', 'guides', 'water_routes', 'ticket_types', 'trips', 'bookings', 'booking_tickets'];
        $countRows = fn (): array => array_map(fn (string $table): int => $this->app['db']->table($table)->count(), $tables);
        $rowsAfterFirstRun = $countRows();
        $passwordHash = User::query()->sole()->password;

        $this->travel(1)->hours();
        $this->freezeSecond();
        $this->seed(LocalDemoSeeder::class);

        $this->assertSame($rowsAfterFirstRun, $countRows());
        $this->assertSame($passwordHash, User::query()->sole()->password, 'A new hash signs the account out.');
        $this->assertEquals(
            [now()->addMinutes(5), now()->addHours(3), now()->addHours(24)],
            Trip::query()->oldest('scheduled_departure_at')->pluck('scheduled_departure_at')->all(),
        );
    }

    public function test_running_again_after_a_trial_adds_a_fresh_trip_and_keeps_the_used_one(): void
    {
        $this->seed(LocalDemoSeeder::class);
        $released = Trip::query()->has('bookings')->sole();
        BookingTicket::query()->firstOrFail()->update(['released_at' => now()]);

        $this->seed(LocalDemoSeeder::class);
        $boarding = Trip::query()->has('bookings')->whereKeyNot($released->getKey())->sole();
        Voyage::factory()->forTrip($boarding)->create(['status' => VoyageStatus::Ready]);

        $this->seed(LocalDemoSeeder::class);

        $this->assertModelExists($released);
        $this->assertModelExists($boarding);
        $this->assertSame(3, Trip::query()->has('bookings')->count());
    }

    public function test_running_again_replaces_an_empty_trip_that_got_a_booking_even_a_cancelled_one(): void
    {
        $this->freezeSecond();
        $this->seed(LocalDemoSeeder::class);
        [$booked, $stillEmpty] = Trip::query()->doesntHave('bookings')->oldest('scheduled_departure_at')->get()->all();
        Booking::factory()->create(['program_id' => $booked->program_id, 'trip_id' => $booked->getKey()])->delete();
        $bookedDeparture = $booked->scheduled_departure_at;

        $this->travel(1)->hours();
        $this->seed(LocalDemoSeeder::class);

        $this->assertTrue($booked->refresh()->scheduled_departure_at->equalTo($bookedDeparture));
        $this->assertTrue($stillEmpty->refresh()->scheduled_departure_at->equalTo(now()->addHours(3)));
        $this->assertDatabaseCount('trips', 4);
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
}
