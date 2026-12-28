<?php

namespace App\Data\PowerSync\Bookings;

use App\Data\PowerSync\Casts\TrimmedNullableStringCast;
use App\Data\PowerSync\Casts\TrimmedStringCast;
use App\Rules\CallablePhoneNumber;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Validation\Rules\Enum;
use Spatie\LaravelData\Attributes\WithCast;
use Spatie\LaravelData\Data;

/**
 * Validated payload for PowerSync bookings PUT (inner {@code data} object).
 */
final class BookingPutData extends Data
{
    public function __construct(
        public string $program_id,
        public string $trip_id,
        #[WithCast(TrimmedStringCast::class)]
        public string $contact_name,
        #[WithCast(TrimmedNullableStringCast::class)]
        public ?string $contact_email = null,
        #[WithCast(TrimmedNullableStringCast::class)]
        public ?string $contact_phone = null,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule|Enum>>
     */
    public static function rules(): array
    {
        return [
            'program_id' => ['required', 'ulid'],
            'trip_id' => ['required', 'ulid', 'exists:trips,id'],
            'contact_name' => ['required', 'string', 'max:255'],
            'contact_email' => ['nullable', 'email:rfc', 'max:255'],
            'contact_phone' => ['nullable', 'string', 'max:40', 'regex:'.CallablePhoneNumber::CHARACTERS],
        ];
    }
}
