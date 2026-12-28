<?php

namespace App\Data\PowerSync\TicketTypes;

use App\Data\PowerSync\Casts\TrimmedStringCast;
use App\Data\PowerSync\Support\ColumnRules;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Validation\Rules\Enum;
use Spatie\LaravelData\Attributes\WithCast;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * Validated payload for PowerSync ticket_types PATCH (inner {@code data} object).
 */
final class TicketTypePatchData extends Data
{
    public function __construct(
        public string|Optional|null $program_id = new Optional,
        #[WithCast(TrimmedStringCast::class)]
        public string|Optional|null $title = new Optional,
        public int|Optional|null $price_cents = new Optional,
        public bool|Optional|null $is_pay_what_you_can = new Optional,
        public int|Optional|null $min_per_purchase = new Optional,
        public int|Optional|null $max_per_purchase = new Optional,
        public string|Optional|null $depends_on_ticket_type_id = new Optional,
        public int|Optional|null $max_per_reference_ticket = new Optional,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule|Enum>>
     */
    public static function rules(): array
    {
        return ColumnRules::forChange(TicketTypePutData::rules());
    }

    /**
     * @return array<string, string>
     */
    public static function messages(): array
    {
        return TicketTypePutData::messages();
    }
}
