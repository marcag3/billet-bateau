<?php

namespace App\Data\PowerSync\BookingTickets;

use App\Data\PowerSync\Casts\TrimmedNullableStringCast;
use App\Data\PowerSync\Casts\TrimmedStringCast;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Validation\Rules\Enum;
use Spatie\LaravelData\Attributes\WithCast;
use Spatie\LaravelData\Data;

/**
 * Validated payload for PowerSync booking_tickets PUT (inner {@code data} object).
 */
final class BookingTicketPutData extends Data
{
    /**
     * @param  array<string, mixed>|string|null  $custom_fields
     */
    public function __construct(
        public string $booking_id,
        public string $ticket_type_id,
        #[WithCast(TrimmedStringCast::class)]
        public string $name,
        #[WithCast(TrimmedNullableStringCast::class)]
        public ?string $email = null,
        #[WithCast(TrimmedStringCast::class)]
        public ?string $country = null,
        public array|string|null $custom_fields = null,
        #[WithCast(TrimmedNullableStringCast::class)]
        public ?string $waiver_confirmation_id = null,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule|Enum>>
     */
    public static function rules(): array
    {
        return [
            'booking_id' => ['required', 'ulid', 'exists:bookings,id'],
            'ticket_type_id' => ['required', 'ulid'],
            'name' => ['required', 'string', 'max:255'],
            'email' => ['nullable', 'email:rfc', 'max:255'],
            'country' => ['nullable', 'string', 'max:255'],
            'custom_fields' => ['nullable'],
            'waiver_confirmation_id' => ['nullable', 'ulid'],
        ];
    }
}
