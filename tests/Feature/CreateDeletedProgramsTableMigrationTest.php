<?php

namespace Tests\Feature;

use App\Models\Program;
use App\Models\User;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class CreateDeletedProgramsTableMigrationTest extends TestCase
{
    use RefreshDatabase;

    private User $staff;

    private int $lastOpId = 0;

    public function test_it_takes_the_deletions_that_the_journal_knows(): void
    {
        $this->staff = User::factory()->create();
        [$deleted, $deletedTwice, $refusedDeletion, $neverAccepted, $boat] = array_map(static fn (): string => (string) Str::ulid(), range(1, 5));
        $existing = Program::factory()->create()->getKey();
        $this->journal('PUT', $deleted, 'applied');
        $this->journal('DELETE', $deleted, 'applied', '2026-12-28 10:00:00+00');
        $this->journal('DELETE', $deletedTwice, 'applied', '2026-12-28 11:00:00+00');
        $this->journal('DELETE', $deletedTwice, 'applied', '2026-12-28 12:00:00+00');
        $this->journal('DELETE', $refusedDeletion, 'rejected');
        $this->journal('PUT', $neverAccepted, 'rejected');
        $this->journal('DELETE', $neverAccepted, 'applied');
        $this->journal('DELETE', $existing, 'applied');
        $this->journal('DELETE', $boat, 'applied', type: 'boats');
        $migration = $this->migration();
        $migration->down();

        $migration->up();

        $this->assertDatabaseCount('deleted_programs', 2);
        $this->assertDatabaseHas('deleted_programs', ['id' => $deleted, 'deleted_at' => '2026-12-28 10:00:00+00']);
        $this->assertDatabaseHas('deleted_programs', ['id' => $deletedTwice, 'deleted_at' => '2026-12-28 11:00:00+00']);
    }

    private function journal(string $op, string $id, string $status, string $at = '2026-12-28 09:30:00+00', string $type = 'programs'): void
    {
        DB::table('upload_journal')->insert([
            'user_id' => $this->staff->getKey(),
            'client_id' => 'device',
            'op_id' => ++$this->lastOpId,
            'fingerprint' => str_repeat('a', 64),
            'type' => $type,
            'op' => $op,
            'row_id' => $id,
            // A reason may quote what the device sent, even the character U+0000.
            'answer' => json_encode(['status' => $status, 'errors' => ['name' => ["\0"]], 'warnings' => null]),
            'created_at' => $at,
        ]);
    }

    private function migration(): Migration
    {
        return require database_path('migrations/2026_12_28_195837_create_deleted_programs_table.php');
    }
}
