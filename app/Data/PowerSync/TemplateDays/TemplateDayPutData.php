<?php

namespace App\Data\PowerSync\TemplateDays;

use Illuminate\Contracts\Validation\ValidationRule;
use Spatie\LaravelData\Data;

/**
 * Validated payload of a PowerSync template_days PUT that creates a row (inner {@code data} object).
 */
final class TemplateDayPutData extends Data
{
    public function __construct(
        public ?string $program_id,
        public string $name,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule>>
     */
    public static function rules(): array
    {
        return [
            'program_id' => ['nullable', 'ulid'],
            'name' => ['required', 'string', 'max:255'],
        ];
    }
}
