<?php

namespace Tests\Feature;

use App\Models\Trip;
use App\Models\Voyage;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class MarkDeletedVoyagesMigrationTest extends TestCase
{
    use RefreshDatabase;

    public function test_a_departure_keeps_the_id_of_its_creation_and_a_deleted_one_does_not_come_back_with_the_old_tables(): void
    {
        $migration = require database_path('migrations/2026_12_28_204229_mark_deleted_voyages_instead_of_erasing_them.php');
        [$voyage, $older, $deleted] = Voyage::factory()->count(3)->forTrip(Trip::factory()->create())->create();
        $deleted->delete();

        $migration->down();

        $this->assertDatabaseCount('voyages', 2);
        $creationId = (string) Str::ulid();
        DB::table('voyage_creations')->insert([
            'id' => $creationId,
            'trip_id' => $voyage->trip_id,
            'voyage_id' => $voyage->getKey(),
            'water_route_id' => $voyage->water_route_id,
            'created_voyage_id' => $voyage->getKey(),
        ]);

        $migration->up();

        $this->assertSame([$creationId, null], [$voyage->refresh()->creation_id, $older->refresh()->creation_id]);
        $this->assertFalse(Schema::hasTable('voyage_creations') || Schema::hasTable('deleted_rows'));
    }
}
