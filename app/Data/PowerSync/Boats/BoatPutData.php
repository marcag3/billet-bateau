<?php

namespace App\Data\PowerSync\Boats;

use App\Data\PowerSync\Casts\TrimmedNullableStringCast;
use App\Data\PowerSync\Casts\TrimmedStringCast;
use App\Support\NumberLimits;
use Illuminate\Contracts\Validation\ValidationRule;
use Spatie\LaravelData\Attributes\WithCast;
use Spatie\LaravelData\Data;

/**
 * Validated payload of a PowerSync boats PUT that creates a row (inner {@code data} object).
 */
final class BoatPutData extends Data
{
    public function __construct(
        public string $program_id,
        public int $capacity,
        #[WithCast(TrimmedStringCast::class)]
        public ?string $name = null,
        #[WithCast(TrimmedNullableStringCast::class)]
        public ?string $notes = null,
        public ?string $boat_type_id = null,
        public ?string $retired_at = null,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule>>
     */
    public static function rules(): array
    {
        return [
            'program_id' => ['required', 'ulid', 'exists:programs,id'],
            'capacity' => ['required', 'integer', 'min:0', 'max:'.NumberLimits::WHOLE_NUMBER],
            'name' => ['sometimes', 'required', 'string', 'max:255'],
            'notes' => ['nullable', 'string'],
            // A type that was deleted meanwhile does not take the boat with it.
            'boat_type_id' => ['nullable', 'ulid'],
            'retired_at' => ['nullable', 'date'],
        ];
    }
}
