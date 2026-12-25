<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Boat;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

class PowerSyncUploadVoyageRevertTest extends TestCase
{
    use RefreshDatabase;

    public function test_patch_underway_voyage_to_ready_reverts_departure(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Underway,
            'started_at' => now(),
        ]);

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PATCH',
                    'type' => 'voyages',
                    'id' => $voyage->getKey(),
                    'data' => [
                        'status' => 'ready',
                        'started_at' => null,
                    ],
                ],
            ],
        ])->assertOk();

        $voyage->refresh();
        $this->assertSame(VoyageStatus::Ready, $voyage->status);
        $this->assertNull($voyage->started_at);
    }

    public function test_patch_completed_voyage_to_underway_reverts_arrival(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $startedAt = now()->subHours(2);
        $arrivedAt = now()->subHour();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Completed,
            'started_at' => $startedAt,
            'arrived_at' => $arrivedAt,
        ]);

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PATCH',
                    'type' => 'voyages',
                    'id' => $voyage->getKey(),
                    'data' => [
                        'status' => 'underway',
                        'arrived_at' => null,
                    ],
                ],
            ],
        ])->assertOk();

        $voyage->refresh();
        $this->assertSame(VoyageStatus::Underway, $voyage->status);
        $this->assertNull($voyage->arrived_at);
        $this->assertNotNull($voyage->started_at);
    }

    public function test_a_departure_and_an_arrival_undone_offline_leave_the_voyage_boarding(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create(['status' => VoyageStatus::Ready]);
        $voyage->boats()->attach(
            Boat::factory()->create(['program_id' => $program->getKey()]),
            ['id' => (string) Str::ulid()],
        );
        $passenger = Passenger::factory()->create(['voyage_id' => $voyage->getKey()]);
        $upload = fn (array ...$changes) => $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => array_map(static fn (array $data): array => [
                'op' => 'PATCH', 'type' => 'voyages', 'id' => $voyage->getKey(), 'data' => $data,
            ], $changes),
        ])->assertOk();
        $depart = ['status' => 'underway', 'started_at' => '2026-07-01T14:00:00.000Z'];
        $changes = [
            $depart,
            ['status' => 'completed', 'arrived_at' => '2026-07-01T14:01:00.000Z'],
            ['status' => 'underway', 'arrived_at' => null],
            ['status' => 'ready', 'started_at' => null],
        ];

        // The departure had been sent alone, then the device lost the answer and sends everything.
        $upload($depart);
        $upload(...$changes)->assertJsonPath('results.*.status', ['applied', 'applied', 'applied', 'applied']);

        $voyage->refresh();
        $this->assertSame(VoyageStatus::Ready, $voyage->status);
        $this->assertNull($voyage->started_at);
        $this->assertNull($voyage->arrived_at);
        $this->assertSame(1, $voyage->boats()->count());
        $this->assertModelExists($passenger);
    }

    public function test_undoing_a_departure_offline_leaves_a_voyage_that_arrived_meanwhile(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Completed,
            'started_at' => now()->subHour(),
            'arrived_at' => now(),
        ]);

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [[
                'op' => 'PATCH',
                'type' => 'voyages',
                'id' => $voyage->getKey(),
                'data' => ['status' => 'ready', 'started_at' => null],
            ]],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $voyage->refresh();
        $this->assertSame(VoyageStatus::Completed, $voyage->status);
        $this->assertNotNull($voyage->started_at);
    }

    public function test_patch_ready_voyage_to_ready_is_not_a_revert(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Ready,
        ]);

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PATCH',
                    'type' => 'voyages',
                    'id' => $voyage->getKey(),
                    'data' => [
                        'status' => 'ready',
                    ],
                ],
            ],
        ])->assertOk();

        $voyage->refresh();
        $this->assertSame(VoyageStatus::Ready, $voyage->status);
    }

    public function test_patch_underway_voyage_to_draft_is_rejected(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Underway,
            'started_at' => now(),
        ]);

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PATCH',
                    'type' => 'voyages',
                    'id' => $voyage->getKey(),
                    'data' => [
                        'status' => 'draft',
                    ],
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $voyage->refresh();
        $this->assertSame(VoyageStatus::Underway, $voyage->status);
    }

    public function test_patch_completed_voyage_with_non_revert_fields_is_rejected(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $otherTrip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Completed,
            'started_at' => now()->subHour(),
            'arrived_at' => now(),
        ]);

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PATCH',
                    'type' => 'voyages',
                    'id' => $voyage->getKey(),
                    'data' => [
                        'trip_id' => $otherTrip->getKey(),
                    ],
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertSame($trip->getKey(), $voyage->fresh()->trip_id);
    }
}
