<?php

namespace Tests\Feature;

use App\Models\Program;
use App\Models\WaterRoute;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class AddPreparationMinutesToWaterRoutesMigrationTest extends TestCase
{
    use RefreshDatabase;

    public function test_existing_routes_get_fifteen_minutes_unless_they_are_too_short(): void
    {
        $routes = WaterRoute::factory()
            ->for(Program::factory())
            ->forEachSequence(['duration_minutes' => 60], ['duration_minutes' => 16], ['duration_minutes' => 15], ['duration_minutes' => 5])
            ->create();
        $migration = $this->migration();
        $migration->down();

        $migration->up();

        $this->assertSame(
            [15, 15, 0, 0],
            $routes->map(fn (WaterRoute $route): int => $route->refresh()->preparation_minutes)->all(),
        );
    }

    private function migration(): Migration
    {
        return require database_path('migrations/2026_12_24_204416_add_preparation_minutes_to_water_routes_table.php');
    }
}
