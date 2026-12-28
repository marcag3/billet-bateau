<?php

namespace App\Data\PowerSync\TemplateDaySlots;

use App\Data\PowerSync\Support\ColumnRules;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Validation\Rules\Enum;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

final class TemplateDaySlotPatchData extends Data
{
    public function __construct(
        public string|Optional|null $template_day_id = new Optional,
        public int|Optional|null $sort_order = new Optional,
        public string|Optional|null $departure_time = new Optional,
        public int|Optional|null $capacity = new Optional,
        public string|Optional|null $boat_type_id = new Optional,
        public string|Optional|null $water_route_id = new Optional,
        public string|Optional|null $internal_notes = new Optional,
        public string|array|Optional|null $ticket_setup = new Optional,
        /** Left out by the writes queued before slots had a product. */
        public string|Optional|null $product_id = new Optional,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule|Enum>>
     */
    public static function rules(): array
    {
        return ColumnRules::forChange(TemplateDaySlotPutData::rules());
    }
}
