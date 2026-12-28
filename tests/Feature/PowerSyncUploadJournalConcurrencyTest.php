<?php

namespace Tests\Feature;

use App\Actions\PowerSync\ApplyPowerSyncUploadBatchAction;
use App\Enums\BookingCancelledBy;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use Closure;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\Support\RunsSimultaneousRequests;
use Tests\TestCase;

class PowerSyncUploadJournalConcurrencyTest extends TestCase
{
    use RunsSimultaneousRequests;

    /**
     * One of them stops in the middle of its transaction, while the other starts.
     */
    #[TestWith(['update "upload_journal"', null], 'once the upload wrote its answer')]
    #[TestWith(['from "upload_journal" where %for update', null], 'before the upload adds its last warnings')]
    #[TestWith([null, 'delete from "programs"'], 'once the program is deleted')]
    public function test_a_program_deleted_during_an_upload_leaves_no_text(?string $uploadPause, ?string $deletionPause): void
    {
        $staff = User::factory()->create();
        $program = Program::factory()->withOwner($staff)->create();
        $trip = Trip::factory()->forProgram($program)->create();
        $booking = Booking::factory()->forTrip($trip)->create([
            'contact_name' => 'Marie',
            'deleted_at' => now(),
            'cancelled_by' => BookingCancelledBy::Staff,
            'cancelled_by_voyage_id' => Voyage::factory()->forTrip($trip)->create(['status' => VoyageStatus::Cancelled])->getKey(),
        ]);
        [$staffId, $programId] = [$staff->getKey(), $program->getKey()];
        $crud = array_map(static fn (array $data, int $opId): array => [
            'op_id' => $opId, 'op' => 'PATCH', 'type' => 'bookings', 'id' => $booking->getKey(), 'data' => $data,
        ], [['trip_id' => 'refused'], ['trip_id' => $trip->getKey()]], [1, 2]);

        $this->assertSame([true, true], $this->race([
            self::pausedAt($uploadPause, static fn () => ApplyPowerSyncUploadBatchAction::run(['client_id' => 'device', 'crud' => $crud], $staffId)),
            self::pausedAt($deletionPause, static fn () => DB::transaction(static fn () => DB::table('programs')->where('id', $programId)->delete())),
        ]));

        $this->assertModelMissing($program);
        $lines = DB::table('upload_journal')->orderBy('op_id')->get(['status', 'errors', 'warnings', 'follow_up']);
        $this->assertNotEmpty($lines);

        foreach ($lines as $line) {
            $this->assertNotNull($line->status);
            $this->assertSame([null, null, null], [$line->errors, $line->warnings, $line->follow_up]);
        }
    }

    /**
     * Stops once after the first query like this one. Without a query, starts while the other is stopped.
     */
    private static function pausedAt(?string $query, Closure $task): Closure
    {
        return static function () use ($query, $task): void {
            if ($query === null) {
                usleep(500_000);
            }

            $isPaused = false;
            DB::listen(static function (QueryExecuted $executed) use ($query, &$isPaused): void {
                if ($query !== null && ! $isPaused && preg_match('/'.str_replace('%', '.*', $query).'/', $executed->sql) === 1) {
                    $isPaused = true;
                    usleep(1_000_000);
                }
            });

            $task();
        };
    }
}
