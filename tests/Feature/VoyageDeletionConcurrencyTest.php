<?php

namespace Tests\Feature;

use App\Actions\PowerSync\ApplyPowerSyncUploadBatchAction;
use App\Data\PowerSync\PowerSyncUploadEntryStatus;
use App\Enums\VoyageStatus;
use App\Models\Boat;
use App\Models\Booking;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use Closure;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\Support\RunsSimultaneousRequests;
use Tests\TestCase;

/**
 * A device deletes a departure while another one changes it: the second change to arrive sees what the first one did.
 */
class VoyageDeletionConcurrencyTest extends TestCase
{
    use RunsSimultaneousRequests;

    private User $staff;

    private Voyage $voyage;

    private Booking $booking;

    protected function setUp(): void
    {
        parent::setUp();

        $this->staff = User::factory()->create();
        $program = Program::factory()->withOwner($this->staff)->create();
        $this->voyage = Voyage::factory()->forTrip($this->tripOf($program))->create(['status' => VoyageStatus::Ready]);
        $this->voyage->boats()->attach(Boat::factory()->create(['program_id' => $program->getKey()]), ['id' => (string) Str::ulid()]);
        $this->booking = Booking::factory()->forTrip($this->voyage->trip)->create();
    }

    #[TestWith([['status' => 'cancelled']], 'cancellation')]
    #[TestWith([['scheduled_departure_at' => '2026-07-01T14:00:00.000Z']], 'other column')]
    public function test_a_change_during_the_deletion_is_refused_and_changes_nothing(array $change): void
    {
        $succeeded = $this->race([
            $this->upload('DELETE', 'voyages', $this->voyage->getKey(), ['seen_passenger_ids' => []], '/^update "voyages" set "deleted_at"/'),
            $this->upload('PATCH', 'voyages', $this->voyage->getKey(), $change),
        ]);

        $this->assertSame([true, false], $succeeded);
        $this->assertSoftDeleted('voyages', ['id' => $this->voyage->getKey(), 'status' => 'ready', 'started_at' => null, 'scheduled_departure_at' => $this->voyage->scheduled_departure_at]);
        $this->assertFalse($this->booking->refresh()->trashed());
    }

    #[TestWith([true])]
    #[TestWith([false])]
    public function test_a_departure_that_leaves_during_its_deletion_stays(bool $isDeletedFirst): void
    {
        $start = fn (?string $pause): Closure => $this->upload('PATCH', 'voyages', $this->voyage->getKey(), ['status' => 'underway', 'started_at' => '2026-07-01T14:00:00.000Z'], $pause);
        $deletion = fn (?string $pause): Closure => $this->upload('DELETE', 'voyages', $this->voyage->getKey(), ['seen_passenger_ids' => []], $pause);

        $succeeded = $this->race($isDeletedFirst
            ? [$deletion('/^update "voyages" set "deleted_at"/'), $start(null)]
            : [$start('/^update "voyages"/'), $deletion(null)]);

        $this->assertSame([true, $isDeletedFirst], $succeeded);
        $this->assertSame(VoyageStatus::Underway, Voyage::query()->sole()->status);
    }

    public function test_a_guest_moved_to_a_departure_during_its_deletion_stays_where_they_were(): void
    {
        $previous = Voyage::factory()->forTrip($this->tripOf($this->voyage->program))->create(['status' => VoyageStatus::Ready]);
        $passenger = Passenger::factory()->forVoyage($previous)->create();

        $succeeded = $this->race([
            $this->upload('DELETE', 'voyages', $this->voyage->getKey(), ['seen_passenger_ids' => []], '/^update "voyages" set "deleted_at"/'),
            $this->upload('PATCH', 'passengers', $passenger->getKey(), ['voyage_id' => $this->voyage->getKey()]),
        ]);

        $this->assertSame([true, false], $succeeded);
        $this->assertSame($previous->getKey(), $passenger->refresh()->voyage_id);
    }

    public function test_a_departure_deleted_during_the_deletion_of_its_trip_stays_deleted(): void
    {
        $this->booking->forceDelete();

        $succeeded = $this->race([
            $this->upload('DELETE', 'voyages', $this->voyage->getKey(), ['seen_passenger_ids' => []], '/^update "voyages" set "deleted_at"/'),
            $this->upload('DELETE', 'trips', $this->voyage->trip_id, []),
        ]);

        $this->assertSame([true, true], $succeeded);
        $this->assertDatabaseEmpty('trips');
        $this->assertSame(0, Voyage::query()->count());
    }

    public function test_a_guest_kept_from_a_refused_action_during_the_deletion_of_the_departure_stays_on_board(): void
    {
        $staffId = $this->staff->getKey();
        $voyageId = $this->voyage->getKey();
        $crud = [
            ['op' => 'PUT', 'type' => 'voyage_boat', 'id' => (string) Str::ulid(), 'tx_id' => 1, 'data' => [
                'voyage_id' => $voyageId, 'boat_id' => Boat::factory()->create()->getKey(),
            ]],
            ['op' => 'PUT', 'type' => 'passengers', 'id' => (string) Str::ulid(), 'tx_id' => 1, 'data' => [
                'voyage_id' => $voyageId, 'name' => 'Luc Roy',
            ]],
        ];

        $this->race([
            self::pausedAt('/^insert into "passengers"/', static function () use ($crud, $staffId): void {
                ApplyPowerSyncUploadBatchAction::run(['crud' => $crud], $staffId);
            }),
            $this->upload('DELETE', 'voyages', $voyageId, ['seen_passenger_ids' => []]),
        ]);

        $this->assertSame($voyageId, Voyage::query()->sole()->getKey());
        $this->assertSame($voyageId, Passenger::query()->sole()->voyage_id);
    }

    private function tripOf(Program $program): Trip
    {
        return Trip::factory()->withWaterRoute()->forProgram($program)->create();
    }

    /**
     * Counts as refused when its change is.
     *
     * @param  array<string, mixed>  $data
     */
    private function upload(string $op, string $type, string $id, array $data, ?string $pause = null): Closure
    {
        $staffId = $this->staff->getKey();
        $crud = [['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data]];

        return self::pausedAt($pause, static function () use ($crud, $staffId): void {
            $result = ApplyPowerSyncUploadBatchAction::run(['crud' => $crud], $staffId)->results[0];

            if ($result->status !== PowerSyncUploadEntryStatus::Applied) {
                throw ValidationException::withMessages($result->errors ?? []);
            }
        });
    }
}
