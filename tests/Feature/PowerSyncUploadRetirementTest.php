<?php

namespace Tests\Feature;

use App\Models\Boat;
use App\Models\Guide;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

/**
 * A boat or a guide is never erased: staff retire it, and a departure, past or made offline meanwhile, keeps it.
 */
class PowerSyncUploadRetirementTest extends TestCase
{
    use RefreshDatabase;

    private User $staff;

    private Program $program;

    private Boat $boat;

    private Guide $guide;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo('2026-07-01 12:00:00');
        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create();
        $this->boat = Boat::factory()->create(['program_id' => $this->program->getKey()]);
        $this->guide = Guide::factory()->create(['program_id' => $this->program->getKey()]);
    }

    #[TestWith(['boats'])]
    #[TestWith(['guides'])]
    public function test_staff_retire_then_put_back(string $type): void
    {
        $id = $this->idOf($type);

        $this->upload([$this->entry('PATCH', $type, $id, ['retired_at' => '2026-07-01T11:50:00.000Z'])])
            ->assertJsonPath('results.0.status', 'applied');
        $this->assertDatabaseHas($type, ['id' => $id, 'retired_at' => '2026-07-01 11:50:00']);

        $this->upload([$this->entry('PATCH', $type, $id, ['name' => 'Canoe'])])->assertJsonPath('results.0.status', 'applied');
        $this->assertDatabaseHas($type, ['id' => $id, 'name' => 'Canoe', 'retired_at' => '2026-07-01 11:50:00']);

        $this->upload([$this->entry('PATCH', $type, $id, ['retired_at' => null])])->assertJsonPath('results.0.status', 'applied');
        $this->assertDatabaseHas($type, ['id' => $id, 'retired_at' => null]);
    }

    /**
     * An app not updated yet still deletes, and so does a queue that waited offline. Its warning says that the row stays.
     */
    #[TestWith(['boats', 'This boat is not deleted, because voyages may have it. It is out of service instead.'])]
    #[TestWith(['guides', 'This guide is not deleted, because voyages may have them. They are out of service instead.'])]
    public function test_a_deletion_retires_and_keeps_the_first_date(string $type, string $warning): void
    {
        $id = $this->idOf($type);

        foreach (['first', 'again'] as $_) {
            $this->upload([$this->entry('DELETE', $type, $id)])
                ->assertJsonPath('results.0.status', 'applied')
                ->assertJsonPath('results.0.warnings', [$warning]);
            $this->travel(1)->hours();
        }

        $this->assertDatabaseHas($type, ['id' => $id, 'retired_at' => '2026-07-01 12:00:00']);
    }

    public function test_what_was_created_offline_can_be_retired_in_the_same_upload(): void
    {
        [$boatId, $guideId] = [(string) Str::ulid(), (string) Str::ulid()];
        $programId = ['program_id' => $this->program->getKey()];

        $this->upload([
            $this->entry('PUT', 'boats', $boatId, [...$programId, 'name' => 'Rabaska', 'capacity' => 10, 'retired_at' => null]),
            $this->entry('PATCH', 'boats', $boatId, ['retired_at' => '2026-07-01T11:50:00.000Z']),
            $this->entry('PUT', 'guides', $guideId, [...$programId, 'name' => 'Marie', 'retired_at' => null]),
            $this->entry('PATCH', 'guides', $guideId, ['retired_at' => '2026-07-01T11:50:00.000Z']),
        ])->assertJsonPath('results.*.status', array_fill(0, 4, 'applied'));

        $this->assertDatabaseHas('boats', ['id' => $boatId, 'retired_at' => '2026-07-01 11:50:00']);
        $this->assertDatabaseHas('guides', ['id' => $guideId, 'retired_at' => '2026-07-01 11:50:00']);
    }

    #[TestWith([true])]
    #[TestWith([false])]
    public function test_a_departure_made_offline_keeps_its_boat_and_guide_retired_meanwhile(bool $isPlanned): void
    {
        $trip = Trip::factory()->withWaterRoute()->forProgram($this->program)->create();
        $plan = [
            $this->entry('PUT', 'voyages', $trip->getKey(), [
                'program_id' => $this->program->getKey(), 'trip_id' => $trip->getKey(), 'water_route_id' => $trip->product->water_route_id, 'status' => 'ready',
            ]),
            $this->entry('PUT', 'voyage_boat', (string) Str::ulid(), ['voyage_id' => $trip->getKey(), 'boat_id' => $this->boat->getKey()]),
            $this->entry('PUT', 'voyage_guide', (string) Str::ulid(), ['voyage_id' => $trip->getKey(), 'guide_id' => $this->guide->getKey()]),
        ];
        $start = $this->entry('PATCH', 'voyages', $trip->getKey(), ['status' => 'underway', 'started_at' => '2026-07-01T11:55:00.000Z']);
        if ($isPlanned) {
            $this->upload($plan)->assertJsonPath('results.*.status', array_fill(0, 3, 'applied'));
        }

        $this->upload([$this->entry('DELETE', 'boats', $this->boat->getKey()), $this->entry('DELETE', 'guides', $this->guide->getKey())]);
        $response = $this->upload($isPlanned ? [$start] : [...$plan, $start]);

        $count = $isPlanned ? 1 : 4;
        $response->assertJsonPath('results.*.status', array_fill(0, $count, 'applied'))
            ->assertJsonPath('results.*.warnings', array_fill(0, $count, null));
        $voyage = $trip->currentVoyage();
        $this->assertSame([$this->boat->getKey()], $voyage->boats->modelKeys());
        $this->assertSame([$this->guide->getKey()], $voyage->guides->modelKeys());
    }

    #[TestWith(['boats', 'voyage_boat', 'boat_id'])]
    #[TestWith(['guides', 'voyage_guide', 'guide_id'])]
    public function test_the_database_never_takes_one_off_a_departure(string $type, string $pivot, string $column): void
    {
        $trip = Trip::factory()->withWaterRoute()->forProgram($this->program)->create();
        $this->upload([
            $this->entry('PUT', 'voyages', $trip->getKey(), [
                'program_id' => $this->program->getKey(), 'trip_id' => $trip->getKey(), 'water_route_id' => $trip->product->water_route_id, 'status' => 'ready',
            ]),
            $this->entry('PUT', $pivot, (string) Str::ulid(), ['voyage_id' => $trip->getKey(), $column => $this->idOf($type)]),
        ])->assertJsonPath('results.*.status', ['applied', 'applied']);

        $this->assertThrows(
            fn () => DB::transaction(fn () => DB::table($type)->where('id', $this->idOf($type))->delete()),
            QueryException::class,
        );

        // The deletion of the whole program still takes everything.
        $this->upload([$this->entry('DELETE', 'programs', $this->program->getKey())])->assertJsonPath('results.0.status', 'applied');
        $this->assertDatabaseEmpty($pivot);
        $this->assertDatabaseEmpty($type);
    }

    #[TestWith(['boats'])]
    #[TestWith(['guides'])]
    public function test_someone_of_another_program_can_neither_retire_nor_put_back(string $type): void
    {
        $id = $this->idOf($type);
        $stranger = User::factory()->create();
        Program::factory()->withOwner($stranger)->create();

        $this->upload([
            $this->entry('PATCH', $type, $id, ['retired_at' => '2026-07-01T11:50:00.000Z']),
            $this->entry('DELETE', $type, $id),
        ], $stranger)->assertJsonPath('results.*.status', ['rejected', 'rejected']);

        $this->assertDatabaseHas($type, ['id' => $id, 'retired_at' => null]);
    }

    private function idOf(string $type): string
    {
        return $type === 'boats' ? $this->boat->getKey() : $this->guide->getKey();
    }

    /**
     * @param  array<string, mixed>|null  $data
     * @return array<string, mixed>
     */
    private function entry(string $op, string $type, string $id, ?array $data = null): array
    {
        return ['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data];
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     */
    private function upload(array $crud, ?User $user = null): TestResponse
    {
        return $this->actingAs($user ?? $this->staff)->postJson('/api/powersync/upload', ['crud' => $crud])->assertOk();
    }
}
