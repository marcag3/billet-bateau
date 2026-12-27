<?php

namespace App\Data\PowerSync\Bookings;

use App\Data\PowerSync\Casts\TrimmedStringCast;
use App\Rules\CallablePhoneNumber;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Validation\Rules\Enum;
use Spatie\LaravelData\Attributes\WithCast;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * Validated payload for PowerSync bookings PATCH (inner {@code data} object).
 */
final class BookingPatchData extends Data
{
    public function __construct(
        public string|Optional|null $program_id = new Optional,
        public string|Optional|null $trip_id = new Optional,
        #[WithCast(TrimmedStringCast::class)]
        public string|Optional|null $contact_name = new Optional,
        #[WithCast(TrimmedStringCast::class)]
        public string|Optional|null $contact_email = new Optional,
        #[WithCast(TrimmedStringCast::class)]
        public string|Optional|null $contact_phone = new Optional,
        public string|Optional|null $deleted_at = new Optional,
        public string|Optional|null $cancelled_by_voyage_id = new Optional,
        /** Null confirms the booking. Any other value is ignored: a device cannot put it back on hold. */
        public string|Optional|null $confirmation_expires_at = new Optional,
        /** Whether the app told staff that an email would announce this cancellation to the guest. */
        public bool|Optional|null $is_email_announced = new Optional,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule|Enum>>
     */
    public static function rules(): array
    {
        return [
            'program_id' => ['sometimes', 'nullable', 'ulid'],
            'trip_id' => ['sometimes', 'nullable', 'ulid', 'exists:trips,id'],
            'contact_name' => ['sometimes', 'nullable', 'string', 'max:255'],
            'contact_email' => ['sometimes', 'nullable', 'email:rfc', 'max:255'],
            'contact_phone' => ['sometimes', 'nullable', 'string', 'max:40', 'regex:'.CallablePhoneNumber::CHARACTERS],
            'deleted_at' => ['sometimes', 'nullable', 'date'],
            'cancelled_by_voyage_id' => ['sometimes', 'nullable', 'ulid', 'exists:voyages,id'],
            'confirmation_expires_at' => ['sometimes', 'nullable', 'string'],
            'is_email_announced' => ['sometimes', 'nullable', 'boolean'],
        ];
    }
}
