<?php

namespace App\Data\Programs;

use App\Rules\CallablePhoneNumber;
use App\Rules\GuestNameWithoutWebAddress;
use App\Support\GuestName;
use Illuminate\Contracts\Validation\ValidationRule;
use Spatie\LaravelData\Attributes\MergeValidationRules;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Support\Validation\ValidationContext;

#[MergeValidationRules]
final class PublicBookingStoreData extends Data
{
    /**
     * @param  array<string, int>  $ticket_quantities
     * @param  list<string>  $custom_answers
     */
    public function __construct(
        /** Secret drawn by the device: it names the request when it is sent again, and later proves who booked. */
        #[\SensitiveParameter] public string $guest_token,
        public string $trip_id,
        public array $ticket_quantities,
        public string $contact_name,
        public string $contact_email,
        public string $country,
        public ?string $contact_phone = null,
        public ?array $custom_answers = null,
        public ?string $locale = null,
    ) {}

    /**
     * @return array<string, list<string|ValidationRule>>
     */
    public static function rules(?ValidationContext $context = null): array
    {
        return [
            // First: a page still open from before it was sent shows only the first refusal.
            'guest_token' => ['required', 'string', 'regex:/^[A-Za-z0-9]{64}$/D'],
            'trip_id' => ['required', 'ulid'],
            'ticket_quantities' => ['required', 'array'],
            'ticket_quantities.*' => ['integer', 'min:0'],
            'contact_name' => ['required', 'string', 'max:'.GuestName::MAX_LENGTH, new GuestNameWithoutWebAddress],
            'contact_email' => ['required', 'string', 'email', 'max:255'],
            'contact_phone' => ['sometimes', 'nullable', 'string', 'max:40', new CallablePhoneNumber],
            'country' => ['required', 'string', 'size:2', 'regex:/^[A-Za-z]{2}$/'],
            'custom_answers' => ['sometimes', 'nullable', 'array', 'max:20'],
            'custom_answers.*' => ['string', 'min:1', 'max:255'],
            'locale' => ['sometimes', 'nullable', 'string', 'in:en,fr'],
        ];
    }

    /**
     * @return array<string, string>
     */
    public static function messages(): array
    {
        return ['guest_token.required' => __('This page is out of date. Reload it and try again.')];
    }
}
