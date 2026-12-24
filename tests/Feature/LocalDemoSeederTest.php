<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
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

        $trip = Trip::query()->with(['program', 'product'])->sole();
        $user = User::query()->where('email', LocalDemoSeeder::EMAIL)->sole();
        $this->assertTrue($trip->program->userCanManage($user->getKey()));
        $this->assertTrue($trip->scheduled_departure_at->equalTo(now()->addMinutes(5)));
        $this->assertSame($trip->product->capacity, TripSeatOccupancy::forTrip($trip->getKey()));
        $this->assertDatabaseEmpty('passengers');
    }

    public function test_running_again_moves_the_unused_trip_without_duplicates(): void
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
        $this->assertTrue(Trip::query()->sole()->scheduled_departure_at->equalTo(now()->addMinutes(5)));
    }

    public function test_running_again_after_a_trial_adds_a_fresh_trip_and_keeps_the_used_one(): void
    {
        $this->seed(LocalDemoSeeder::class);
        $released = Trip::query()->sole();
        BookingTicket::query()->firstOrFail()->update(['released_at' => now()]);

        $this->seed(LocalDemoSeeder::class);
        $boarding = Trip::query()->whereKeyNot($released->getKey())->sole();
        Voyage::factory()->forTrip($boarding)->create(['status' => VoyageStatus::Ready]);

        $this->seed(LocalDemoSeeder::class);

        $this->assertModelExists($released);
        $this->assertModelExists($boarding);
        $this->assertDatabaseCount('trips', 3);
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
