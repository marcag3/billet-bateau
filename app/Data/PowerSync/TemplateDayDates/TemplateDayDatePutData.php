<?php

namespace App\Data\PowerSync\TemplateDayDates;

use Illuminate\Contracts\Validation\ValidationRule;
use Spatie\LaravelData\Data;

/**
 * Validated payload of a PowerSync template_day_dates PUT that creates a row (inner {@code data} object).
 */
final class TemplateDayDatePutData extends Data
{
    public function __construct(
        public ?string $template_day_id = null,
        public ?string $service_date = null,
        public ?string $program_id = null,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule>>
     */
    public static function rules(): array
    {
        return [
            'template_day_id' => ['nullable', 'ulid', 'exists:template_days,id'],
            'service_date' => ['nullable', 'date'],
            'program_id' => ['nullable', 'ulid'],
        ];
    }
}
