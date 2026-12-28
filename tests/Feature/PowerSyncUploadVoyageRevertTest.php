<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Boat;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Models\WaterRoute;
use App\Support\Voyages\VoyageAlias;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Support\NumbersUploads;
use Tests\TestCase;

class PowerSyncUploadVoyageRevertTest extends TestCase
{
    use NumbersUploads;
    use RefreshDatabase;

    /** @var array<string, array<string, mixed>> The changes already sent, which keep their number. */
    private array $sent = [];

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
        [$user, $voyage] = $this->boardingVoyage();
        $passenger = Passenger::factory()->create(['voyage_id' => $voyage->getKey()]);
        $changes = self::departureAndArrivalUndone();

        // The departure had been sent alone, then the device lost the answer and sends everything, twice.
        $this->upload($user, $voyage, $changes[0]);
        foreach (range(1, 2) as $ignored) {
            $this->upload($user, $voyage, ...$changes)
                ->assertJsonPath('results.*.status', ['applied', 'applied', 'applied', 'applied']);
        }

        $voyage->refresh();
        $this->assertSame(VoyageStatus::Ready, $voyage->status);
        $this->assertNull($voyage->started_at);
        $this->assertNull($voyage->arrived_at);
        $this->assertSame(1, $voyage->boats()->count());
        $this->assertModelExists($passenger);
    }

    #[DataProvider('mistakesUndoneOffline')]
    public function test_undoing_a_mistake_offline_keeps_what_another_device_recorded(array $recorded, array $mistake, array $undo, string $reason): void
    {
        [$user, $voyage] = $this->boardingVoyage();
        $voyage->update($recorded);

        $this->upload($user, $voyage, $mistake);
        $this->upload($user, $voyage, $undo)
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors.voyage', [$reason]);

        $this->assertEquals($recorded, $voyage->refresh()->only(array_keys($recorded)));
    }

    /**
     * @return array<string, array{array<string, mixed>, array<string, mixed>, array<string, mixed>, string}>
     */
    public static function mistakesUndoneOffline(): array
    {
        $startedAt = CarbonImmutable::parse('2026-07-01T14:10:00Z');
        $arrivedAt = CarbonImmutable::parse('2026-07-01T15:10:00Z');

        return [
            'a departure' => [
                ['status' => VoyageStatus::Underway, 'started_at' => $startedAt, 'arrived_at' => null],
                ['status' => 'underway', 'started_at' => '2026-07-01T14:00:00.000Z'],
                ['status' => 'ready', 'started_at' => null, 'undone_started_at' => '2026-07-01T14:00:00.000Z'],
                'This departure was also recorded or corrected on another device, at 10:10 AM: it stays under way. If it is wrong, undo it again.',
            ],
            'an arrival' => [
                ['status' => VoyageStatus::Completed, 'started_at' => $startedAt, 'arrived_at' => $arrivedAt],
                ['status' => 'completed', 'arrived_at' => '2026-07-01T15:00:00.000Z'],
                ['status' => 'underway', 'arrived_at' => null, 'undone_arrived_at' => '2026-07-01T15:00:00.000Z'],
                'This arrival was also recorded or corrected on another device, at 11:10 AM: the trip stays completed. If it is wrong, undo it again.',
            ],
        ];
    }

    public function test_a_departure_and_an_arrival_undone_offline_keep_the_departure_of_another_device(): void
    {
        [$user, $voyage] = $this->boardingVoyage();
        $voyage->update(['status' => VoyageStatus::Underway, 'started_at' => '2026-07-01T14:10:00Z']);

        $this->upload($user, $voyage, ...self::departureAndArrivalUndone())
            ->assertJsonPath('results.*.status', ['applied', 'applied', 'applied', 'rejected']);

        $voyage->refresh();
        $this->assertSame(VoyageStatus::Underway, $voyage->status);
        $this->assertTrue($voyage->started_at->equalTo('2026-07-01T14:10:00Z'));
        $this->assertNull($voyage->arrived_at);
    }

    public function test_a_departure_undone_then_recorded_again_is_not_refused_when_it_is_sent_again(): void
    {
        [$user, $voyage] = $this->boardingVoyage();
        $changes = [
            ['status' => 'underway', 'started_at' => '2026-07-01T14:00:00.000Z'],
            ['status' => 'ready', 'started_at' => null, 'undone_started_at' => '2026-07-01T14:00:00.000Z'],
            ['status' => 'underway', 'started_at' => '2026-07-01T14:20:00.000Z'],
        ];

        foreach (range(1, 2) as $ignored) {
            $this->upload($user, $voyage, ...$changes)
                ->assertJsonPath('results.*.status', ['applied', 'applied', 'applied']);

            $this->assertSame(VoyageStatus::Underway, $voyage->refresh()->status);
            $this->assertTrue($voyage->started_at->equalTo('2026-07-01T14:20:00Z'));
        }
    }

    public function test_a_departure_sent_again_keeps_the_time_that_staff_corrected_since(): void
    {
        [$user, $voyage] = $this->boardingVoyage();
        $departure = ['status' => 'underway', 'started_at' => '2026-07-01T14:00:00.000Z'];

        $this->upload($user, $voyage, $departure);
        $this->upload($user, $voyage, ['started_at' => '2026-07-01T13:55:00.000Z'])
            ->assertJsonPath('results.0.status', 'applied');
        $this->upload($user, $voyage, $departure)->assertJsonPath('results.0.status', 'applied');

        $this->assertTrue($voyage->refresh()->started_at->equalTo('2026-07-01T13:55:00Z'));
    }

    public function test_a_departure_corrected_then_undone_offline_keeps_the_one_of_another_device(): void
    {
        [$user, $voyage] = $this->boardingVoyage();
        $voyage->update(['status' => VoyageStatus::Underway, 'started_at' => '2026-07-01T14:10:00Z']);
        $changes = [
            ['status' => 'underway', 'started_at' => '2026-07-01T14:00:00.789Z'],
            ['started_at' => '2026-07-01T13:55:00.000Z', 'replaced_started_at' => '2026-07-01T14:00:00.789Z'],
            ['status' => 'ready', 'started_at' => null, 'undone_started_at' => '2026-07-01T13:55:00.000Z'],
        ];

        foreach (range(1, 2) as $ignored) {
            $this->upload($user, $voyage, ...$changes)
                ->assertJsonPath('results.*.status', ['applied', 'rejected', 'rejected'])
                ->assertJsonPath('results.1.errors.voyage', [
                    'The departure time was also recorded or corrected on another device: it stays at 10:10 AM. If it is wrong, correct it again.',
                ])
                ->assertJsonPath('results.2.errors.voyage', [
                    'This departure was also recorded or corrected on another device, at 10:10 AM: it stays under way. If it is wrong, undo it again.',
                ]);

            $this->assertSame(VoyageStatus::Underway, $voyage->refresh()->status);
            $this->assertTrue($voyage->started_at->equalTo('2026-07-01T14:10:00Z'));
        }
    }

    /**
     * @param  array<string, mixed>  $recorded
     * @param  array<string, string>  $correction
     */
    #[DataProvider('correctionsMadeTooLate')]
    public function test_a_time_corrected_offline_does_not_replace_the_one_of_another_device(array $recorded, array $correction, string $reason): void
    {
        [$user, $voyage] = $this->boardingVoyage();
        $voyage->update(['status' => VoyageStatus::Underway, ...$recorded]);

        $this->upload($user, $voyage, $correction)
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors.voyage', [$reason]);

        $this->assertEquals($recorded, $voyage->refresh()->only(array_keys($recorded)));
    }

    /**
     * @return array<string, array{array<string, mixed>, array<string, string>, string}>
     */
    public static function correctionsMadeTooLate(): array
    {
        $startedAt = CarbonImmutable::parse('2026-07-01T14:10:00Z');

        return [
            'a departure' => [
                ['started_at' => $startedAt],
                ['started_at' => '2026-07-01T13:55:00.000Z', 'replaced_started_at' => '2026-07-01T14:00:00.000Z'],
                'The departure time was also recorded or corrected on another device: it stays at 10:10 AM. If it is wrong, correct it again.',
            ],
            'an arrival' => [
                ['started_at' => $startedAt, 'arrived_at' => CarbonImmutable::parse('2026-07-01T15:10:00Z')],
                ['arrived_at' => '2026-07-01T14:55:00.000Z', 'replaced_arrived_at' => '2026-07-01T15:00:00.000Z'],
                'The arrival time was also recorded or corrected on another device: it stays at 11:10 AM. If it is wrong, correct it again.',
            ],
        ];
    }

    /**
     * @param  list<array<string, ?string>>  $changes
     * @param  array<string, ?string>  $expected
     */
    #[DataProvider('correctionsSentAgain')]
    public function test_a_batch_with_corrected_times_gives_the_same_result_when_it_is_sent_again(array $changes, array $expected): void
    {
        [$user, $voyage] = $this->boardingVoyage();

        foreach (['sent once', 'sent again'] as $time) {
            $this->assertSame(
                array_fill(0, count($changes), 'applied'),
                $this->upload($user, $voyage, ...$changes)->json('results.*.status'),
                $time,
            );
            $voyage->refresh();
            $this->assertSame($expected, [
                'status' => $voyage->status->value,
                'started_at' => $voyage->started_at?->format('H:i'),
                'arrived_at' => $voyage->arrived_at?->format('H:i'),
            ], $time);
        }
    }

    /**
     * @return array<string, array{list<array<string, ?string>>, array<string, ?string>}>
     */
    public static function correctionsSentAgain(): array
    {
        $departure = ['status' => 'underway', 'started_at' => '2026-07-01T14:00:00.789Z'];
        $correction = ['started_at' => '2026-07-01T13:55:00.000Z', 'replaced_started_at' => '2026-07-01T14:00:00.789Z'];
        $secondCorrection = ['started_at' => '2026-07-01T13:50:00.000Z', 'replaced_started_at' => '2026-07-01T13:55:00.000Z'];
        $arrival = ['status' => 'completed', 'arrived_at' => '2026-07-01T15:00:00.789Z'];

        return [
            'a correction' => [
                [$departure, $correction],
                ['status' => 'underway', 'started_at' => '13:55', 'arrived_at' => null],
            ],
            'two corrections' => [
                [$departure, $correction, $secondCorrection],
                ['status' => 'underway', 'started_at' => '13:50', 'arrived_at' => null],
            ],
            'a correction taken back' => [
                [$departure, $correction, ['started_at' => '2026-07-01T14:00:00.000Z', 'replaced_started_at' => '2026-07-01T13:55:00.000Z']],
                ['status' => 'underway', 'started_at' => '14:00', 'arrived_at' => null],
            ],
            'a correction, then the departure is undone' => [
                [$departure, $correction, ['status' => 'ready', 'started_at' => null, 'undone_started_at' => '2026-07-01T13:55:00.000Z']],
                ['status' => 'ready', 'started_at' => null, 'arrived_at' => null],
            ],
            'two corrections, then the arrival' => [
                [$departure, $correction, $secondCorrection, $arrival],
                ['status' => 'completed', 'started_at' => '13:50', 'arrived_at' => '15:00'],
            ],
            'an arrival undone and recorded again' => [
                [
                    $departure,
                    $arrival,
                    ['status' => 'underway', 'arrived_at' => null, 'undone_arrived_at' => '2026-07-01T15:00:00.789Z'],
                    ['status' => 'completed', 'arrived_at' => '2026-07-01T15:20:00.000Z'],
                ],
                ['status' => 'completed', 'started_at' => '14:00', 'arrived_at' => '15:20'],
            ],
            'times typed before the departure and the arrival' => [
                [
                    ['started_at' => '2026-07-01T13:55:00.000Z', 'replaced_started_at' => null],
                    $departure,
                    ['arrived_at' => '2026-07-01T14:55:00.000Z', 'replaced_arrived_at' => null],
                    $arrival,
                ],
                ['status' => 'completed', 'started_at' => '14:00', 'arrived_at' => '15:00'],
            ],
        ];
    }

    public function test_a_route_changed_with_a_time_corrected_again_is_told_when_another_device_corrected_the_time(): void
    {
        [$user, $voyage] = $this->boardingVoyage();
        $voyage->update(['status' => VoyageStatus::Underway, 'started_at' => '2026-07-01T14:10:00Z']);
        $routeId = $voyage->water_route_id;
        $timeReason = 'The departure time was also recorded or corrected on another device: it stays at 10:10 AM. If it is wrong, correct it again.';

        $this->upload($user, $voyage, ...$this->routeAndTimeThenTimeAgain($this->otherRoute($voyage)))
            ->assertJsonPath('results.*.status', ['rejected', 'rejected'])
            ->assertJsonPath('results.0.errors.voyage', [$timeReason, 'The other changes made at the same time were not saved either: route. Make them again if needed.'])
            ->assertJsonPath('results.1.errors.voyage', [$timeReason]);

        $this->assertTrue($voyage->refresh()->started_at->equalTo('2026-07-01T14:10:00Z'));
        $this->assertSame($routeId, $voyage->water_route_id);
    }

    /**
     * The app keeps one notice for a departure, which says the reason once.
     */
    public function test_a_time_corrected_twice_offline_gives_the_same_reason_twice_when_another_device_recorded_it(): void
    {
        [$user, $voyage] = $this->boardingVoyage();
        $voyage->update(['status' => VoyageStatus::Underway, 'started_at' => '2026-07-01T14:10:00Z']);

        $reason = ['voyage' => ['The departure time was also recorded or corrected on another device: it stays at 10:10 AM. If it is wrong, correct it again.']];

        $this->upload(
            $user,
            $voyage,
            ['started_at' => '2026-07-01T13:55:00.000Z', 'replaced_started_at' => '2026-07-01T14:00:00.000Z'],
            ['started_at' => '2026-07-01T13:50:00.000Z', 'replaced_started_at' => '2026-07-01T13:55:00.000Z'],
        )->assertJsonPath('results.*.errors', [$reason, $reason]);

        $this->assertTrue($voyage->refresh()->started_at->equalTo('2026-07-01T14:10:00Z'));
    }

    public function test_changes_saved_with_a_time_corrected_again_are_not_refused_when_the_batch_is_sent_again(): void
    {
        [$user, $voyage] = $this->boardingVoyage();
        $voyage->update(['status' => VoyageStatus::Underway, 'started_at' => '2026-07-01T14:00:00Z']);
        [$first, $second] = $this->routeAndTimeThenTimeAgain($route = $this->otherRoute($voyage));
        $first['scheduled_departure_at'] = '2026-07-01T13:45:00.789Z';
        // The device created the departure under its own id.
        $aliased = (new Voyage)->forceFill(['id' => (string) Str::ulid()]);
        VoyageAlias::remember($aliased->id, $voyage);

        foreach (range(1, 2) as $ignored) {
            $this->upload($user, $aliased, $first, $second)
                ->assertJsonPath('results.*.status', ['applied', 'applied']);

            $voyage->refresh();
            $this->assertSame($route->getKey(), $voyage->water_route_id);
            $this->assertTrue($voyage->scheduled_departure_at->equalTo('2026-07-01T13:45:00Z'));
            $this->assertTrue($voyage->started_at->equalTo('2026-07-01T13:50:00Z'));
        }
    }

    public function test_a_route_changed_twice_with_the_time_is_not_refused_when_the_batch_is_sent_again(): void
    {
        [$user, $voyage] = $this->boardingVoyage();
        $voyage->update(['status' => VoyageStatus::Underway, 'started_at' => '2026-07-01T14:00:00Z']);
        [$first, $second] = $this->routeAndTimeThenTimeAgain($this->otherRoute($voyage));
        $second['water_route_id'] = $this->otherRoute($voyage)->getKey();

        foreach (range(1, 2) as $ignored) {
            $this->upload($user, $voyage, $first, $second)
                ->assertJsonPath('results.*.status', ['applied', 'applied']);

            $this->assertSame($second['water_route_id'], $voyage->refresh()->water_route_id);
        }
    }

    public function test_a_planned_departure_cleared_with_a_time_corrected_again_is_told(): void
    {
        [$user, $voyage] = $this->boardingVoyage();
        $voyage->update([
            'status' => VoyageStatus::Underway,
            'started_at' => '2026-07-01T14:10:00Z',
            'scheduled_departure_at' => '2026-07-01T13:45:00Z',
        ]);
        [$first, $second] = $this->routeAndTimeThenTimeAgain($voyage->waterRoute);

        // A column that no longer exists changes nothing.
        $this->upload($user, $voyage, [...$first, 'scheduled_departure_at' => null, 'unknown' => 'x'], $second)
            ->assertJsonPath('results.*.status', ['rejected', 'rejected'])
            ->assertJsonPath('results.0.errors.voyage.1', 'The other changes made at the same time were not saved either: planned departure. Make them again if needed.');

        $this->assertTrue($voyage->refresh()->scheduled_departure_at->equalTo('2026-07-01T13:45:00Z'));
    }

    public function test_a_route_refused_for_itself_is_told_even_if_the_time_saved_with_it_is_corrected_later(): void
    {
        [$user, $voyage] = $this->boardingVoyage();
        $voyage->update(['status' => VoyageStatus::Underway, 'started_at' => '2026-07-01T14:00:00Z']);
        $changes = $this->routeAndTimeThenTimeAgain($this->otherRoute($voyage));
        $changes[0]['water_route_id'] = (string) Str::ulid();

        $this->upload($user, $voyage, ...$changes)
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonStructure(['results' => [['errors' => ['water_route_id']]]]);
    }

    public function test_a_departure_refused_because_the_trip_is_cancelled_is_told_even_if_its_time_is_corrected_later(): void
    {
        [$user, $voyage] = $this->boardingVoyage();
        $voyage->update(['status' => VoyageStatus::Cancelled, 'cancelled_from_status' => 'ready']);

        $this->upload(
            $user,
            $voyage,
            ['status' => 'underway', 'started_at' => '2026-07-01T14:00:00.000Z'],
            ['started_at' => '2026-07-01T13:55:00.000Z', 'replaced_started_at' => '2026-07-01T14:00:00.000Z'],
        )->assertJsonPath('results.0.status', 'rejected');
    }

    public function test_an_undo_queued_before_the_undone_time_was_sent_is_still_accepted(): void
    {
        [$user, $voyage] = $this->boardingVoyage();
        $voyage->update(['status' => VoyageStatus::Underway, 'started_at' => '2026-07-01T14:10:00Z']);

        $this->upload($user, $voyage, ['status' => 'ready', 'started_at' => null])
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertSame(VoyageStatus::Ready, $voyage->refresh()->status);
    }

    /**
     * Milliseconds as a device writes them, which the database does not keep.
     *
     * @return list<array<string, ?string>>
     */
    private static function departureAndArrivalUndone(): array
    {
        return [
            ['status' => 'underway', 'started_at' => '2026-07-01T14:00:00.789Z'],
            ['status' => 'completed', 'arrived_at' => '2026-07-01T14:01:00.789Z'],
            ['status' => 'underway', 'arrived_at' => null, 'undone_arrived_at' => '2026-07-01T14:01:00.789Z'],
            ['status' => 'ready', 'started_at' => null, 'undone_started_at' => '2026-07-01T14:00:00.789Z'],
        ];
    }

    /**
     * What the page of a departure sends when staff save another route with a corrected time, then correct it again.
     *
     * @return list<array<string, ?string>>
     */
    private function routeAndTimeThenTimeAgain(WaterRoute $route): array
    {
        return [
            [
                'water_route_id' => $route->getKey(),
                'started_at' => '2026-07-01T13:55:00.000Z',
                'replaced_started_at' => '2026-07-01T14:00:00.000Z',
            ],
            ['started_at' => '2026-07-01T13:50:00.000Z', 'replaced_started_at' => '2026-07-01T13:55:00.000Z'],
        ];
    }

    private function otherRoute(Voyage $voyage): WaterRoute
    {
        return WaterRoute::factory()->create(['program_id' => $voyage->program_id]);
    }

    /**
     * @return array{User, Voyage}
     */
    private function boardingVoyage(): array
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create(['timezone' => 'America/Toronto']);
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create(['status' => VoyageStatus::Ready]);
        $voyage->boats()->attach(
            Boat::factory()->create(['program_id' => $program->getKey()]),
            ['id' => (string) Str::ulid()],
        );

        return [$user, $voyage];
    }

    /**
     * @param  array<string, ?string>  ...$changes
     */
    private function upload(User $user, Voyage $voyage, array ...$changes): TestResponse
    {
        return $this->actingAs($user)->postJson('/api/powersync/upload', [
            'client_id' => self::CLIENT_ID,
            'crud' => array_map(fn (array $data): array => $this->sent[serialize($data)] ??= $this->numbered([
                'op' => 'PATCH', 'type' => 'voyages', 'id' => $voyage->getKey(), 'data' => $data,
            ]), $changes),
        ])->assertOk();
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
