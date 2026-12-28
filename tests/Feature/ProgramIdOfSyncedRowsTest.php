<?php

namespace Tests\Feature;

use App\Models\Boat;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Guide;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TemplateDay;
use App\Models\TemplateDaySlot;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * PowerSync sends a row to the staff of its `program_id`: it must be the program of its parent, whoever writes it.
 */
class ProgramIdOfSyncedRowsTest extends TestCase
{
    use RefreshDatabase;

    private User $staff;

    private Program $program;

    private Program $otherProgram;

    protected function setUp(): void
    {
        parent::setUp();

        $this->staff = User::factory()->create();
        [$this->program, $this->otherProgram] = Program::factory()->count(2)->withOwner($this->staff)->create()->all();
    }

    #[DataProvider('tables')]
    public function test_a_row_that_a_device_sends_gets_the_program_of_its_parent(string $table, string $parentColumn): void
    {
        $id = (string) Str::ulid();

        $this->actingAs($this->staff)->postJson('/api/powersync/upload', ['crud' => [
            ['op' => 'PUT', 'type' => $table, 'id' => $id, 'data' => [
                ...$this->columnsOf($table),
                $parentColumn => $this->parentIn($this->program, $parentColumn)->getKey(),
                'program_id' => $this->otherProgram->getKey(),
            ]],
        ]])->assertOk()->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseHas($table, ['id' => $id, 'program_id' => $this->program->getKey()]);
    }

    #[DataProvider('tables')]
    public function test_a_row_keeps_the_program_of_its_parent_without_eloquent(string $table, string $parentColumn): void
    {
        $id = (string) Str::ulid();
        DB::table($table)->insertOrIgnore([
            ...$this->columnsOf($table),
            'id' => $id,
            $parentColumn => $this->parentIn($this->program, $parentColumn)->getKey(),
            'program_id' => $this->otherProgram->getKey(),
        ]);
        $this->assertDatabaseHas($table, ['id' => $id, 'program_id' => $this->program->getKey()]);

        DB::table($table)->where('id', $id)->update([$parentColumn => $this->parentIn($this->otherProgram, $parentColumn)->getKey()]);

        $this->assertDatabaseHas($table, ['id' => $id, 'program_id' => $this->otherProgram->getKey()]);
    }

    #[DataProvider('tables')]
    public function test_the_database_refuses_a_row_and_a_parent_of_two_programs(string $table, string $parentColumn): void
    {
        $parent = $this->parentIn($this->program, $parentColumn);
        DB::table($table)->insert([...$this->columnsOf($table), 'id' => (string) Str::ulid(), $parentColumn => $parent->getKey()]);

        foreach ([$table, $parent->getTable()] as $changed) {
            try {
                DB::transaction(fn () => DB::table($changed)->update(['program_id' => $this->otherProgram->getKey()]));
                $this->fail("{$changed} changed program alone.");
            } catch (QueryException $exception) {
                $this->assertSame('23503', $exception->getCode());
            }
        }
    }

    #[DataProvider('tables')]
    public function test_a_row_still_leaves_with_its_parent(string $table, string $parentColumn): void
    {
        $parent = $this->parentIn($this->program, $parentColumn);
        DB::table($table)->insert([...$this->columnsOf($table), 'id' => (string) Str::ulid(), $parentColumn => $parent->getKey()]);

        DB::table($parent->getTable())->where('id', $parent->getKey())->delete();

        $this->assertDatabaseEmpty($table);
    }

    /**
     * @return array<string, array{string, string}>
     */
    public static function tables(): array
    {
        return [
            'ticket' => ['booking_tickets', 'booking_id'],
            'passenger' => ['passengers', 'voyage_id'],
            'boat of a departure' => ['voyage_boat', 'voyage_id'],
            'guide of a departure' => ['voyage_guide', 'voyage_id'],
            'slot of a template day' => ['template_day_slots', 'template_day_id'],
        ];
    }

    public function test_the_migration_gives_existing_rows_the_program_of_their_parent(): void
    {
        $migration = $this->migration();
        $migration->down();
        $this->assertFalse(Schema::hasColumn('passengers', 'program_id'));
        $cancelled = Booking::factory()->forProgram($this->otherProgram)->create(['deleted_at' => now()]);
        $ticket = BookingTicket::factory()->create(['booking_id' => $cancelled->getKey()]);
        $slot = TemplateDaySlot::factory()->forTemplateDay(TemplateDay::factory()->forProgram($this->otherProgram)->create())->create();
        $voyage = $this->voyageIn($this->program);
        // Of two programs: the voyage decides, as it always did.
        $passenger = Passenger::factory()->forVoyage($voyage)->create(['booking_id' => $cancelled->getKey()]);
        $voyage->boats()->attach(Boat::factory()->create(['program_id' => $this->otherProgram->getKey()]), ['id' => (string) Str::ulid()]);
        $voyage->guides()->attach(Guide::factory()->create(['program_id' => $this->program->getKey()]), ['id' => (string) Str::ulid()]);

        $migration->up();

        $this->assertSame($this->otherProgram->getKey(), $ticket->refresh()->program_id);
        $this->assertSame($this->otherProgram->getKey(), $slot->refresh()->program_id);
        $this->assertSame($this->program->getKey(), $passenger->refresh()->program_id);
        $this->assertDatabaseHas('voyage_boat', ['program_id' => $this->program->getKey()]);
        $this->assertDatabaseHas('voyage_guide', ['program_id' => $this->program->getKey()]);
    }

    /**
     * What each table needs besides its parent.
     *
     * @return array<string, mixed>
     */
    private function columnsOf(string $table): array
    {
        return match ($table) {
            'booking_tickets' => [
                'ticket_type_id' => TicketType::factory()->forProgram($this->program)->create()->getKey(),
                'name' => 'Marie Roy',
                'country' => 'CA',
            ],
            'passengers' => ['name' => 'Marie Roy'],
            'voyage_boat' => ['boat_id' => Boat::factory()->create(['program_id' => $this->program->getKey()])->getKey()],
            'voyage_guide' => ['guide_id' => Guide::factory()->create(['program_id' => $this->program->getKey()])->getKey()],
            'template_day_slots' => ['departure_time' => '09:30:00', 'capacity' => 8, 'sort_order' => 0],
        };
    }

    private function parentIn(Program $program, string $parentColumn): Model
    {
        return match ($parentColumn) {
            'booking_id' => Booking::factory()->forTrip(Trip::factory()->forProgram($program)->create())->create(),
            'voyage_id' => $this->voyageIn($program),
            'template_day_id' => TemplateDay::factory()->forProgram($program)->create(),
        };
    }

    private function voyageIn(Program $program): Voyage
    {
        return Voyage::factory()->forTrip(Trip::factory()->forProgram($program)->create())->create();
    }

    private function migration(): Migration
    {
        return require database_path('migrations/2026_12_28_192310_add_program_id_to_tables_synced_through_a_parent.php');
    }
}
