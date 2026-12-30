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
use Carbon\CarbonInterface;
use Closure;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\Support\RunsSimultaneousRequests;
use Tests\TestCase;

/**
 * One of the two requests stops in the middle of its transaction, while the other starts.
 */
class PowerSyncUploadJournalConcurrencyTest extends TestCase
{
    use RunsSimultaneousRequests;

    private const string DELETION = 'DELETE FROM programs WHERE id = ?';

    private User $staff;

    private Program $program;

    private Booking $booking;

    protected function setUp(): void
    {
        parent::setUp();

        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create();
        $trip = Trip::factory()->forProgram($this->program)->create();
        $this->booking = Booking::factory()->forTrip($trip)->create([
            'contact_name' => 'Marie',
            'deleted_at' => now(),
            'cancelled_by' => BookingCancelledBy::Staff,
            'cancelled_by_voyage_id' => Voyage::factory()->forTrip($trip)->create(['status' => VoyageStatus::Cancelled])->getKey(),
        ]);
    }

    #[TestWith(['/^update "upload_journal"/'], 'once the upload wrote its first answer')]
    #[TestWith(['/^update "bookings"/'], 'once the upload changed a row that the deletion waits for')]
    #[TestWith([null], 'once the program is deleted')]
    public function test_a_program_deleted_during_an_upload_leaves_no_text(?string $uploadPause): void
    {
        $succeeded = $this->race([
            $this->upload($uploadPause),
            $this->statement(self::DELETION, $uploadPause === null ? '/^DELETE/' : null),
        ]);

        $this->assertSame([true, true], $succeeded);
        $this->assertModelMissing($this->program);
        $this->assertJournalSaysNothingAboutTheProgram();
    }

    /**
     * The last warnings are read before the deletion is over, and written after it began.
     */
    public function test_a_program_deleted_while_the_last_warnings_are_added_leaves_no_text(): void
    {
        $succeeded = $this->race([
            $this->upload('/from "upload_journal" where .*for update/', isWarned: true),
            $this->statement(self::DELETION),
        ]);

        $this->assertSame([true, true], $succeeded);
        $this->assertModelMissing($this->program);
        $this->assertJournalSaysNothingAboutTheProgram();
    }

    /**
     * Its web address is a key of the program: its change holds the same lock as a deletion.
     */
    public function test_a_program_that_only_changes_during_an_upload_loses_no_text(): void
    {
        $succeeded = $this->race([
            $this->upload(isWarned: true),
            $this->statement("UPDATE programs SET slug = 'dockside' WHERE id = ?", '/^UPDATE/'),
        ]);

        $this->assertSame([true, true], $succeeded);
        [$refused, $warned] = DB::table('upload_journal')->orderBy('op_id')->get()->all();
        $this->assertNotNull($refused->errors);
        $this->assertStringContainsString('Marie', (string) $warned->warnings);
    }

    /**
     * Each follow-up notes on both bookings that their guest knows the new time.
     */
    public function test_two_devices_that_move_the_same_trips_in_opposite_order_tell_every_guest(): void
    {
        $trips = Trip::factory()->count(2)->forProgram($this->program)->create(['scheduled_departure_at' => now()->addDays(3)]);
        foreach ($trips as $trip) {
            Booking::factory()->forTrip($trip)->create(['contact_email' => 'guest@example.com']);
        }
        $tripIds = $trips->modelKeys();

        $succeeded = $this->race([
            $this->reschedule('one', $tripIds, now()->addDays(4)),
            $this->reschedule('two', array_reverse($tripIds), now()->addDays(5)),
        ]);

        $this->assertSame([true, true], $succeeded);
        $this->assertSame(4, DB::table('jobs')->count());
        $this->assertSame(0, DB::table('upload_journal')->whereNotNull('follow_up')->count());
    }

    /**
     * @param  list<string>  $tripIds
     */
    private function reschedule(string $device, array $tripIds, CarbonInterface $departure): Closure
    {
        $staffId = $this->staff->getKey();
        $crud = array_map(static fn (string $id, int $position): array => [
            'op_id' => $position + 1, 'op' => 'PATCH', 'type' => 'trips', 'id' => $id,
            'data' => ['scheduled_departure_at' => $departure->format('Y-m-d\TH:i:s.v\Z')],
        ], $tripIds, array_keys($tripIds));

        return self::pausedAt('/^update "bookings" set "departure_informed_at"/', static function () use ($device, $crud, $staffId): void {
            config(['queue.default' => 'database']);
            ApplyPowerSyncUploadBatchAction::run(['client_id' => $device, 'crud' => $crud], $staffId);
        });
    }

    private function assertJournalSaysNothingAboutTheProgram(): void
    {
        $lines = DB::table('upload_journal')->get();
        $this->assertCount(2, $lines);
        $this->assertStringNotContainsString('Marie', $lines->toJson());

        // A change received once the program is gone has none, and a reason that names nobody.
        foreach ($lines->whereNotNull('program_id') as $line) {
            $this->assertSame([null, null, null], [$line->errors, $line->warnings, $line->follow_up]);
        }
    }

    /**
     * A device that sends a refused change, then one that the server warns about once all is applied. It sends them again
     * after a failure.
     *
     * @param  bool  $isWarned  Counts as refused when the last answer does not name the guest.
     */
    private function upload(?string $pause = null, bool $isWarned = false): Closure
    {
        $staffId = $this->staff->getKey();
        $crud = array_map(fn (array $data, int $opId): array => [
            'op_id' => $opId, 'op' => 'PATCH', 'type' => 'bookings', 'id' => $this->booking->getKey(), 'data' => $data,
            'program_id' => $this->program->getKey(),
        ], [['trip_id' => 'refused'], ['trip_id' => $this->booking->trip_id, 'contact_name' => 'Marie-Eve']], [1, 2]);

        return self::pausedAt($pause, static function () use ($crud, $staffId, $isWarned): void {
            $results = retry(
                20,
                static fn () => ApplyPowerSyncUploadBatchAction::run(['client_id' => 'device', 'crud' => $crud], $staffId)->results,
                200,
                static fn (\Throwable $exception): bool => $exception instanceof QueryException && $exception->getCode() === '55P03',
            );

            if ($isWarned && ! str_contains($results[1]->warnings[0] ?? '', 'Marie')) {
                throw ValidationException::withMessages(['warnings' => 'None.']);
            }
        });
    }

    private function statement(string $sql, ?string $pause = null): Closure
    {
        $programId = $this->program->getKey();

        return self::pausedAt($pause, static fn () => DB::transaction(static fn () => DB::statement($sql, [$programId])));
    }
}
