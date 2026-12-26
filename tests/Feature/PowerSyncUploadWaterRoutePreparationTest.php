<?php

namespace Tests\Feature;

use App\Models\Program;
use App\Models\User;
use App\Models\WaterRoute;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PowerSyncUploadWaterRoutePreparationTest extends TestCase
{
    use RefreshDatabase;

    private User $user;

    private Program $program;

    protected function setUp(): void
    {
        parent::setUp();

        $this->user = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->user)->create();
    }

    /**
     * @param  array<string, int|null>  $times
     */
    #[DataProvider('newRoutes')]
    public function test_put_creates_a_route_with_its_preparation_time(array $times, int $expected): void
    {
        $id = (string) Str::ulid();

        $this->upload('PUT', $id, $this->routeData($times))->assertJsonPath('results.0.status', 'applied');

        $this->assertSame($expected, WaterRoute::query()->findOrFail($id)->preparation_minutes);
    }

    /**
     * @return array<string, array{array<string, int|null>, int}>
     */
    public static function newRoutes(): array
    {
        return [
            'chosen' => [['duration_minutes' => 60, 'preparation_minutes' => 20], 20],
            'none' => [['duration_minutes' => 60, 'preparation_minutes' => 0], 0],
            'sent by an older device' => [['duration_minutes' => 60], 15],
            'unknown to the device' => [['duration_minutes' => 60, 'preparation_minutes' => null], 15],
            'short route of an older device' => [['duration_minutes' => 15], 0],
        ];
    }

    /**
     * @param  array<string, int|null>  $times
     */
    #[DataProvider('changesOfAnHourWithTwentyMinutes')]
    public function test_an_existing_route_keeps_a_valid_preparation_time(string $op, array $times, int $expected): void
    {
        $route = $this->hourWithTwentyMinutes();

        $this->upload($op, $route->getKey(), $op === 'PUT' ? $this->routeData($times) : $times)
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertSame($expected, $route->refresh()->preparation_minutes);
        $this->assertSame($times['duration_minutes'] ?? 60, $route->duration_minutes);
    }

    /**
     * @return array<string, array{string, array<string, int|null>, int}>
     */
    public static function changesOfAnHourWithTwentyMinutes(): array
    {
        return [
            'PUT without it' => ['PUT', ['duration_minutes' => 90], 20],
            'PUT without it, now too short' => ['PUT', ['duration_minutes' => 10], 0],
            'PATCH of the total' => ['PATCH', ['duration_minutes' => 90], 20],
            'PATCH of the total, now too short' => ['PATCH', ['duration_minutes' => 20], 15],
            'PATCH of the preparation' => ['PATCH', ['preparation_minutes' => 59], 59],
            'PATCH of the preparation to nothing' => ['PATCH', ['preparation_minutes' => 0], 0],
            'PATCH that does not know it' => ['PATCH', ['preparation_minutes' => null], 20],
            'PATCH of both' => ['PATCH', ['duration_minutes' => 120, 'preparation_minutes' => 60], 60],
        ];
    }

    /**
     * @param  array<string, int>  $times
     */
    #[DataProvider('invalidTimes')]
    public function test_rejects_a_preparation_time_that_leaves_no_time_on_the_water(string $op, array $times): void
    {
        $route = $this->hourWithTwentyMinutes();

        $this->upload($op, $route->getKey(), $op === 'PUT' ? $this->routeData($times) : $times)
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonStructure(['results' => [['errors' => ['preparation_minutes']]]]);

        $this->assertSame([60, 20], [$route->refresh()->duration_minutes, $route->preparation_minutes]);
    }

    /**
     * @return array<string, array{string, array<string, int>}>
     */
    public static function invalidTimes(): array
    {
        return [
            'PUT, as long as the total' => ['PUT', ['duration_minutes' => 30, 'preparation_minutes' => 30]],
            'PUT, negative' => ['PUT', ['duration_minutes' => 30, 'preparation_minutes' => -1]],
            'PATCH of both, as long as the total' => ['PATCH', ['duration_minutes' => 30, 'preparation_minutes' => 30]],
            'PATCH of the preparation, as long as the saved total' => ['PATCH', ['preparation_minutes' => 60]],
            'PATCH, negative' => ['PATCH', ['preparation_minutes' => -1]],
        ];
    }

    private function hourWithTwentyMinutes(): WaterRoute
    {
        return WaterRoute::factory()->for($this->program)->create([
            'duration_minutes' => 60,
            'preparation_minutes' => 20,
        ]);
    }

    /**
     * @param  array<string, int|null>  $times
     * @return array<string, mixed>
     */
    private function routeData(array $times): array
    {
        return [
            'program_id' => $this->program->getKey(),
            'name' => 'Canal loop',
            'trace' => '{"type":"LineString","coordinates":[[-73.5673,45.5017],[-73.5540,45.5080]]}',
            ...$times,
        ];
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function upload(string $op, string $id, array $data): TestResponse
    {
        return $this->actingAs($this->user)->postJson('/api/powersync/upload', [
            'crud' => [['op' => $op, 'type' => 'water_routes', 'id' => $id, 'data' => $data]],
        ])->assertOk();
    }
}
