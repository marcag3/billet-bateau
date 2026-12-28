<?php

namespace App\Data\PowerSync\Voyages;

use Carbon\CarbonImmutable;
use Spatie\LaravelData\Data;

final class VoyageResolvedPutData extends Data
{
    public function __construct(
        public string $program_id,
        public ?string $trip_id,
        public string $water_route_id,
        public ?CarbonImmutable $scheduled_departure_at,
        public string $status,
    ) {}
}
