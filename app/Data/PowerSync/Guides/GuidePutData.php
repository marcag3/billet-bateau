<?php

namespace App\Data\PowerSync\Guides;

use App\Data\PowerSync\Casts\TrimmedStringCast;
use Illuminate\Contracts\Validation\ValidationRule;
use Spatie\LaravelData\Attributes\WithCast;
use Spatie\LaravelData\Data;

/**
 * Validated payload of a PowerSync guides PUT that creates a row (inner {@code data} object).
 */
final class GuidePutData extends Data
{
    public function __construct(
        public string $program_id,
        #[WithCast(TrimmedStringCast::class)]
        public string $name,
        public ?string $staff_user_id = null,
        public ?string $retired_at = null,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule>>
     */
    public static function rules(): array
    {
        return [
            'program_id' => ['required', 'ulid'],
            'name' => ['required', 'string', 'max:255'],
            'staff_user_id' => ['nullable', 'ulid', 'exists:users,id'],
            'retired_at' => ['nullable', 'date'],
        ];
    }
}
