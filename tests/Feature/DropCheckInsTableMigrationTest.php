<?php

namespace Tests\Feature;

use App\Models\Booking;
use App\Models\Passenger;
use App\Models\Trip;
use App\Models\Voyage;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;
use Tests\TestCase;

class DropCheckInsTableMigrationTest extends TestCase
{
    use RefreshDatabase;

    public function test_the_table_leaves_with_its_deleted_rows_and_the_passengers_stay(): void
    {
        $migration = $this->rolledBackMigration();
        $voyage = Voyage::factory()->forTrip(Trip::factory()->create())->create();
        $checkInId = $this->checkIn($voyage);
        $passenger = $this->passengerOf($checkInId, $voyage);
        DB::table('check_ins')->where('id', $this->checkIn($voyage))->delete();
        $this->assertDatabaseHas('deleted_rows', ['table_name' => 'check_ins']);
        DB::table('deleted_rows')->insert(['table_name' => 'passengers', 'id' => (string) Str::ulid()]);

        $migration->up();

        $this->assertFalse(Schema::hasTable('check_ins'));
        $this->assertFalse(Schema::hasColumn('passengers', 'check_in_id'));
        $this->assertSame(['passengers'], DB::table('deleted_rows')->pluck('table_name')->all());
        $this->assertSame($checkInId, $passenger->refresh()->booking_id);
    }

    public function test_a_note_or_a_check_in_without_a_passenger_stops_the_migration_and_is_named(): void
    {
        $migration = $this->rolledBackMigration();
        $voyage = Voyage::factory()->forTrip(Trip::factory()->create())->create();
        [$plain, $withNote, $withoutPassenger] = [$this->checkIn($voyage), $this->checkIn($voyage, 'Wheelchair'), $this->checkIn($voyage)];
        $this->passengerOf($plain, $voyage);
        $this->passengerOf($withNote, $voyage);

        try {
            $migration->up();
            $this->fail('The migration went through.');
        } catch (RuntimeException $exception) {
            $this->assertStringContainsString($withNote, $exception->getMessage());
            $this->assertStringContainsString($withoutPassenger, $exception->getMessage());
            $this->assertStringNotContainsString($plain, $exception->getMessage());
        }

        $this->assertDatabaseCount('check_ins', 3);
        $this->assertSame(2, DB::table('passengers')->whereNotNull('check_in_id')->count());
    }

    /** Has the id of its booking, like those that the devices created. */
    private function checkIn(Voyage $voyage, ?string $notes = null): string
    {
        $id = Booking::factory()->create(['program_id' => $voyage->program_id, 'trip_id' => $voyage->trip_id])->getKey();
        DB::table('check_ins')->insert(['id' => $id, 'booking_id' => $id, 'voyage_id' => $voyage->getKey(), 'notes' => $notes]);

        return $id;
    }

    private function passengerOf(string $checkInId, Voyage $voyage): Passenger
    {
        $passenger = Passenger::factory()->forVoyage($voyage)->create(['booking_id' => $checkInId]);
        DB::table('passengers')->where('id', $passenger->getKey())->update(['check_in_id' => $checkInId]);

        return $passenger;
    }

    private function rolledBackMigration(): Migration
    {
        // Drops `deleted_rows`, which this one fills.
        (require database_path('migrations/2026_12_28_204229_mark_deleted_voyages_instead_of_erasing_them.php'))->down();
        $migration = require database_path('migrations/2026_12_27_111909_drop_check_ins_table.php');
        $migration->down();

        return $migration;
    }
}
