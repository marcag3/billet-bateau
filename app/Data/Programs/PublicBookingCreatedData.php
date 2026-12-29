<?php

namespace App\Data\Programs;

use App\Enums\PublicBookingStatus;
use App\Models\Booking;
use Spatie\LaravelData\Data;

final class PublicBookingCreatedData extends Data
{
    public function __construct(
        public string $id,
        public PublicBookingStatus $status,
        public string $trip_id,
        public int $total_tickets,
        public string $contact_name,
        public string $contact_email,
        /** End of the hold while the guest confirms their email address; null once confirmed. */
        public ?string $confirmation_expires_at,
        public GuestBookingSummaryData $summary,
        /** Null when it is not known, or not to be paid. */
        public ?BookingTotalData $total,
        /** Proves later that the request comes from the device that booked. Only in the answer to the booking itself. */
        public ?string $guest_token = null,
        /** Whether an earlier try of the same request made it: it may not hold what this one asks for. */
        public bool $was_already_made = false,
    ) {}

    public static function forBooking(
        Booking $booking,
        #[\SensitiveParameter] ?string $guestToken = null,
        bool $wasAlreadyMade = false,
    ): self {
        $summary = GuestBookingSummaryData::forBooking($booking);

        return new self(
            id: (string) $booking->getKey(),
            status: PublicBookingStatus::of($booking),
            trip_id: (string) $booking->trip_id,
            total_tickets: $booking->bookingTickets->count(),
            contact_name: (string) $booking->contact_name,
            contact_email: (string) $booking->contact_email,
            confirmation_expires_at: $booking->confirmation_expires_at?->toIso8601String(),
            summary: $summary,
            total: BookingTotalData::forBooking($booking),
            guest_token: $guestToken,
            was_already_made: $wasAlreadyMade,
        );
    }
}
