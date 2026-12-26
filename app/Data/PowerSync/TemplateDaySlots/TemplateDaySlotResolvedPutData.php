<?php

namespace App\Data\PowerSync\TemplateDaySlots;

use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Validation\Rules\Enum;
use Spatie\LaravelData\Data;

/**
 * Fully validated merged shape for PowerSync template_day_slots PUT before persistence.
 */
final class TemplateDaySlotResolvedPutData extends Data
{
    /**
     * @param  array<string, mixed>|null  $ticket_setup
     */
    public function __construct(
        public int $sort_order,
        public string $departure_time,
        public int $capacity,
        public ?string $boat_type_id,
        public ?string $water_route_id,
        public ?string $internal_notes,
        public ?array $ticket_setup,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule|Enum>>
     */
    public static function rules(): array
    {
        return [
            'sort_order' => ['required', 'integer', 'min:0'],
            'departure_time' => ['required', 'string', 'regex:/^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$/'],
            'capacity' => ['required', 'integer', 'min:1'],
            'boat_type_id' => ['nullable', 'ulid', 'exists:boat_types,id'],
            'water_route_id' => ['nullable', 'ulid', 'exists:water_routes,id'],
            'internal_notes' => ['nullable', 'string', 'max:2000'],
            'ticket_setup' => ['nullable', 'array'],
        ];
    }
}
