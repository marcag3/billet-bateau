<?php

namespace Tests\Feature;

use App\Models\Program;
use App\Models\TicketType;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class RefuseToDeleteWhatAnotherRowUsesMigrationTest extends TestCase
{
    use RefreshDatabase;

    public function test_a_maximum_without_its_reference_goes_and_its_ticket_type_can_be_saved_again(): void
    {
        $staff = User::factory()->create();
        $ofProgram = ['program_id' => Program::factory()->withOwner($staff)->create()->getKey()];
        $adult = TicketType::factory()->create($ofProgram);
        $child = TicketType::factory()->create([...$ofProgram, 'depends_on_ticket_type_id' => $adult->getKey(), 'max_per_reference_ticket' => 2]);
        $orphan = TicketType::factory()->create([...$ofProgram, 'depends_on_ticket_type_id' => null, 'max_per_reference_ticket' => 3]);
        $migration = require database_path('migrations/2026_12_30_071110_refuse_to_delete_what_another_row_uses.php');
        $migration->down();

        $migration->up();

        $this->assertSame(2, $child->refresh()->max_per_reference_ticket);
        $this->assertNull($orphan->refresh()->max_per_reference_ticket);
        $this->actingAs($staff)->postJson('/api/powersync/upload', [
            'crud' => [['op' => 'PATCH', 'type' => 'ticket_types', 'id' => $orphan->getKey(), 'data' => ['title' => 'Aîné']]],
        ])->assertJsonPath('results.0.status', 'applied');
    }
}
