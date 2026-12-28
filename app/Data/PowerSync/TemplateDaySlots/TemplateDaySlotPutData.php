<?php

namespace App\Data\PowerSync\TemplateDaySlots;

use App\Support\NumberLimits;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Validation\Rules\Enum;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

final class TemplateDaySlotPutData extends Data
{
    public function __construct(
        public string $template_day_id,
        public string $departure_time,
        public int $capacity,
        public int $sort_order = 0,
        public ?string $boat_type_id = null,
        public ?string $water_route_id = null,
        public ?string $internal_notes = null,
        public string|array|null $ticket_setup = null,
        /** Left out by the writes queued before slots had a product. */
        public string|Optional|null $product_id = new Optional,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule|Enum>>
     */
    public static function rules(): array
    {
        return [
            'template_day_id' => ['required', 'ulid', 'exists:template_days,id'],
            'sort_order' => ['sometimes', 'required', 'integer', 'min:0', 'max:'.NumberLimits::INTEGER_COLUMN],
            'departure_time' => ['required', 'string', 'regex:/^([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d$/'],
            'capacity' => ['required', 'integer', 'min:1', 'max:'.NumberLimits::INTEGER_COLUMN],
            'boat_type_id' => ['nullable', 'ulid', 'exists:boat_types,id'],
            'water_route_id' => ['nullable', 'ulid', 'exists:water_routes,id'],
            'internal_notes' => ['nullable', 'string', 'max:2000'],
            'ticket_setup' => ['nullable'],
            'product_id' => ['sometimes', 'nullable', 'ulid'],
        ];
    }
}
