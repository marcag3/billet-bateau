<?php

namespace App\Data\Programs;

use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Customer;
use App\Models\Program;
use App\Support\BookingQuestions;
use App\Support\CleanText;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Validator;
use Spatie\LaravelData\Data;

/**
 * What a customer already gave with their confirmed bookings, cancelled ones included, to fill the next one.
 * Each value is the last one that the online form accepts: staff may have saved others.
 */
final class CustomerPrefillData extends Data
{
    /**
     * @param  string  $email  Of the account: the page may still show another one.
     * @param  array<string, string>  $answers  By question that the program asks now. Those never answered are left out.
     */
    public function __construct(
        public string $email,
        public ?string $phone,
        public ?string $country,
        public array $answers,
    ) {}

    public static function forCustomer(Customer $customer, Program $program): self
    {
        $bookings = $customer->confirmedBookings()
            ->withTrashed()
            ->with(['bookingTickets' => static fn ($tickets) => $tickets->orderBy('id')])
            ->latest()
            ->orderByDesc('id')
            ->get();

        /** @var Collection<int, BookingTicket> $programTickets */
        $programTickets = $bookings->where('program_id', $program->getKey())->flatMap->bookingTickets;

        $answers = [];
        foreach (BookingQuestions::list($program->booking_questions) as $question) {
            $answer = self::firstAccepted(
                'custom_answers.*',
                $programTickets->map(static fn (BookingTicket $ticket): mixed => BookingQuestions::answers($ticket->custom_fields)[$question] ?? null),
            );
            if ($answer !== null) {
                $answers[$question] = $answer;
            }
        }

        return new self(
            email: $customer->email,
            phone: self::firstAccepted('contact_phone', $bookings->map(static fn (Booking $booking): mixed => $booking->contact_phone)),
            country: self::firstAccepted('country', $bookings->flatMap->bookingTickets->map(static fn (BookingTicket $ticket): mixed => $ticket->country)),
            answers: $answers,
        );
    }

    /**
     * @param  'contact_phone'|'country'|'custom_answers.*'  $field  Of the online form.
     * @param  Collection<int, mixed>  $values
     */
    private static function firstAccepted(string $field, Collection $values): ?string
    {
        $rules = ['value' => PublicBookingStoreData::rules()[$field]];
        $clean = $field === 'contact_phone' ? CleanText::phone(...) : CleanText::clean(...);

        return $values
            ->map(static fn (mixed $value): string => is_string($value) ? $clean($value) : '')
            ->first(static fn (string $value): bool => $value !== '' && Validator::make(['value' => $value], $rules)->passes());
    }
}
