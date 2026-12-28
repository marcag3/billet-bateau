<?php

namespace App\Data\PowerSync\Trips;

use Carbon\CarbonImmutable;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Validation\Rules\Enum;
use Spatie\LaravelData\Data;

/**
 * Validated payload of a PowerSync trips PUT that creates a row (inner {@code data} object).
 */
final class TripPutData extends Data
{
    public function __construct(
        public string $program_id,
        public CarbonImmutable $scheduled_departure_at,
        public string $product_id,
        public string|array|null $ticket_setup = null,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule|Enum>>
     */
    public static function rules(): array
    {
        return [
            'program_id' => ['required', 'ulid'],
            'scheduled_departure_at' => ['required', 'date'],
            'product_id' => ['required', 'ulid', 'exists:products,id'],
            'ticket_setup' => ['nullable'],
        ];
    }
}
