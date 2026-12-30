<?php

namespace Tests\Feature;

use App\Actions\PowerSync\ApplyPowerSyncUploadBatchAction;
use App\Data\PowerSync\PowerSyncUploadEntryStatus;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Models\WaterRoute;
use Closure;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\Support\RunsSimultaneousRequests;
use Tests\TestCase;

class ProgramDeletionConcurrencyTest extends TestCase
{
    use RunsSimultaneousRequests;

    private const int MILLISECOND = 1_000;

    #[TestWith([true, true], 'on the departure of a trip')]
    #[TestWith([true, false], 'on a departure created for them')]
    #[TestWith([false, true], 'on a departure without a trip')]
    #[TestWith([false, false], 'on a departure without a trip created for them')]
    public function test_a_guest_who_boards_while_the_owner_deletes_the_program_keeps_it(bool $hasTrip, bool $hasDeparture): void
    {
        $owner = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();
        $route = WaterRoute::factory()->create(['program_id' => $program->getKey()]);
        $trip = $hasTrip ? Trip::factory()->withWaterRoute()->forProgram($program)->create() : null;
        $voyageId = $trip?->getKey() ?? (string) Str::ulid();
        if ($hasDeparture) {
            Voyage::factory()->adHoc($owner, $route)->create(['id' => $voyageId, 'trip_id' => $trip?->getKey()]);
        }
        $boarding = [
            ...($hasDeparture ? [] : [[
                'op' => 'PUT',
                'type' => 'voyages',
                'id' => $voyageId,
                'data' => ['program_id' => $program->getKey(), 'trip_id' => $trip?->getKey(), 'water_route_id' => $route->getKey(), 'status' => 'ready'],
            ]]),
            ['op' => 'PUT', 'type' => 'passengers', 'id' => (string) Str::ulid(), 'data' => ['voyage_id' => $voyageId, 'name' => 'Luc Roy']],
        ];

        [$hasBoarded, $isDeleted] = $this->race([
            self::upload($boarding, $owner, committedAfter: 1_000 * self::MILLISECOND),
            self::upload([['op' => 'DELETE', 'type' => 'programs', 'id' => $program->getKey()]], $owner, startsAfter: 500 * self::MILLISECOND),
        ]);

        $this->assertSame([true, false], [$hasBoarded, $isDeleted]);
        $this->assertSame(1, Voyage::query()->findOrFail($voyageId)->passengers()->count());
    }

    public function test_a_guest_who_books_while_the_owner_deletes_the_program_keeps_it(): void
    {
        $owner = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create(['scheduled_departure_at' => now()->addDay()]);
        $booking = ['op' => 'PUT', 'type' => 'bookings', 'id' => (string) Str::ulid(), 'data' => [
            'program_id' => $program->getKey(), 'trip_id' => $trip->getKey(), 'contact_name' => 'Luc Roy',
        ]];

        [$hasBooked, $isDeleted] = $this->race([
            self::upload([$booking], $owner, committedAfter: 1_000 * self::MILLISECOND),
            self::upload([['op' => 'DELETE', 'type' => 'programs', 'id' => $program->getKey()]], $owner, startsAfter: 500 * self::MILLISECOND),
        ]);

        $this->assertSame([true, false], [$hasBooked, $isDeleted]);
        $this->assertModelExists($program);
    }

    /**
     * Counts as refused when any entry is.
     *
     * @param  list<array<string, mixed>>  $crud
     */
    private static function upload(array $crud, User $staff, int $startsAfter = 0, int $committedAfter = 0): Closure
    {
        $staffId = $staff->getKey();

        return static function () use ($crud, $staffId, $startsAfter, $committedAfter): void {
            usleep($startsAfter);

            DB::transaction(static function () use ($crud, $staffId, $committedAfter): void {
                foreach (ApplyPowerSyncUploadBatchAction::run(['crud' => $crud], $staffId)->results as $result) {
                    if ($result->status !== PowerSyncUploadEntryStatus::Applied) {
                        throw ValidationException::withMessages($result->errors ?? []);
                    }
                }

                usleep($committedAfter);
            });
        };
    }
}
