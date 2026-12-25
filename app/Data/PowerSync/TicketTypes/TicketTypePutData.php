<?php

namespace App\Data\PowerSync\TicketTypes;

use App\Data\PowerSync\Casts\TrimmedStringCast;
use Illuminate\Contracts\Validation\ValidationRule;
use Spatie\LaravelData\Attributes\WithCast;
use Spatie\LaravelData\Data;

/**
 * Validated payload of a PowerSync ticket_types PUT that creates a row (inner {@code data} object).
 */
final class TicketTypePutData extends Data
{
    public function __construct(
        public ?string $program_id = null,
        #[WithCast(TrimmedStringCast::class)]
        public ?string $title = null,
        public ?int $price_cents = null,
        public ?bool $is_pay_what_you_can = null,
        public ?int $min_per_purchase = null,
        public ?int $max_per_purchase = null,
        public ?string $depends_on_ticket_type_id = null,
        public ?int $max_per_reference_ticket = null,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule>>
     */
    public static function rules(): array
    {
        return [
            'program_id' => ['nullable', 'ulid', 'exists:programs,id'],
            'title' => ['nullable', 'string', 'max:255'],
            'price_cents' => ['nullable', 'integer', 'min:0'],
            'is_pay_what_you_can' => ['nullable', 'boolean'],
            'min_per_purchase' => ['nullable', 'integer', 'min:0'],
            'max_per_purchase' => ['nullable', 'integer', 'min:0'],
            'depends_on_ticket_type_id' => ['nullable', 'ulid', 'exists:ticket_types,id'],
            'max_per_reference_ticket' => ['nullable', 'integer', 'min:1'],
        ];
    }
}
