<?php

namespace App\Data\PowerSync\WaterRoutes;

use App\Data\PowerSync\Casts\GeoJsonLineStringCast;
use App\Data\PowerSync\Casts\TrimmedStringCast;
use App\Rules\GeoJsonLineStringRule;
use App\Support\NumberLimits;
use Clickbar\Magellan\Data\Geometries\LineString;
use Illuminate\Contracts\Validation\ValidationRule;
use Spatie\LaravelData\Attributes\WithCast;
use Spatie\LaravelData\Data;

/**
 * Validated payload of a PowerSync water_routes PUT that creates a row (inner {@code data} object).
 */
final class WaterRoutePutData extends Data
{
    public function __construct(
        public int $duration_minutes,
        public string $program_id,
        #[WithCast(TrimmedStringCast::class)]
        public ?string $name = null,
        public ?int $preparation_minutes = null,
        #[WithCast(GeoJsonLineStringCast::class)]
        public ?LineString $trace = null,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule>>
     */
    public static function rules(): array
    {
        return [
            'program_id' => ['required', 'ulid'],
            'duration_minutes' => ['required', 'integer', 'min:1', 'max:'.NumberLimits::WHOLE_NUMBER],
            'trace' => ['nullable', 'string', new GeoJsonLineStringRule],
            'name' => ['sometimes', 'required', 'string', 'max:255'],
            'preparation_minutes' => ['nullable', 'integer', 'min:0', 'max:'.NumberLimits::WHOLE_NUMBER],
        ];
    }
}
