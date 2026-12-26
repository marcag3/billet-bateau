<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Trip;
use App\Models\Voyage;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class TripCurrentVoyageTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @param  list<array{id: string, status: string}>  $voyages
     */
    #[DataProvider('casesSharedWithTheClient')]
    public function test_picks_the_same_departure_as_the_client(array $voyages, string $current): void
    {
        $trip = Trip::factory()->withWaterRoute()->create();

        foreach ($voyages as $voyage) {
            Voyage::factory()->forTrip($trip)->create($voyage);
        }

        $this->assertSame($current, $trip->currentVoyage()?->getKey());
    }

    public function test_the_shared_cases_cover_every_status(): void
    {
        $statuses = Arr::pluck(Arr::collapse(Arr::pluck(self::casesSharedWithTheClient(), 'voyages')), 'status');

        $this->assertEqualsCanonicalizing(array_column(VoyageStatus::cases(), 'value'), array_values(array_unique($statuses)));
    }

    /**
     * @return array<string, array{voyages: list<array{id: string, status: string}>, current: string}>
     */
    public static function casesSharedWithTheClient(): array
    {
        $json = file_get_contents(__DIR__.'/../Fixtures/current-voyage-cases.json');
        ['cases' => $cases] = json_decode((string) $json, true, flags: JSON_THROW_ON_ERROR);

        return array_map(
            static fn (array $case): array => Arr::only($case, ['voyages', 'current']),
            array_column($cases, null, 'name'),
        );
    }
}
