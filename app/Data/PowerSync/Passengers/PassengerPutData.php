<?php

namespace App\Data\PowerSync\Passengers;

use App\Data\PowerSync\Casts\TrimmedNullableStringCast;
use App\Data\PowerSync\Casts\TrimmedStringCast;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Enum;
use Spatie\LaravelData\Attributes\WithCast;
use Spatie\LaravelData\Data;

final class PassengerPutData extends Data
{
    public function __construct(
        public string $voyage_id,
        #[WithCast(TrimmedStringCast::class)]
        public string $name,
        public ?string $booking_id = null,
        public ?string $booking_ticket_id = null,
        #[WithCast(TrimmedNullableStringCast::class)]
        public ?string $notes = null,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule|Enum>>
     */
    public static function rules(): array
    {
        return [
            'voyage_id' => ['required', 'ulid', Rule::exists('voyages', 'id')->withoutTrashed()],
            'name' => ['required', 'string', 'max:255'],
            // Neither has to exist: someone who boarded stays on the manifest when their sale is refused.
            'booking_id' => ['nullable', 'ulid'],
            'booking_ticket_id' => ['nullable', 'ulid'],
            'notes' => ['nullable', 'string'],
        ];
    }
}
