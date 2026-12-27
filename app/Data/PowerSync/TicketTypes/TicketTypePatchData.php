<?php

namespace App\Data\PowerSync\TicketTypes;

use App\Data\PowerSync\Casts\TrimmedStringCast;
use App\Support\NumberLimits;
use App\Support\Price;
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
        return [
            'program_id' => ['sometimes', 'nullable', 'ulid', 'exists:programs,id'],
            'title' => ['sometimes', 'nullable', 'string', 'max:255'],
            'price_cents' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:'.NumberLimits::PRICE_CENTS],
            'is_pay_what_you_can' => ['sometimes', 'nullable', 'boolean'],
            'min_per_purchase' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:'.NumberLimits::WHOLE_NUMBER],
            'max_per_purchase' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:'.NumberLimits::WHOLE_NUMBER],
            'depends_on_ticket_type_id' => ['sometimes', 'nullable', 'ulid', 'exists:ticket_types,id'],
            'max_per_reference_ticket' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:'.NumberLimits::WHOLE_NUMBER],
        ];
    }

    /**
     * @return array<string, string>
     */
    public static function messages(): array
    {
        return [
            // In dollars: the usual one would give the limit in cents.
            'price_cents.max' => __('The price cannot be more than :max.', ['max' => Price::format(NumberLimits::PRICE_CENTS)]),
        ];
    }
}
