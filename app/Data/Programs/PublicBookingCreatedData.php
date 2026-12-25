<?php

namespace App\Data\Programs;

use App\Actions\CancelPublicBookingAction;
use App\Enums\PublicBookingStatus;
use App\Models\Booking;
use Spatie\LaravelData\Data;

final class PublicBookingCreatedData extends Data
{
    /**
     * @param  list<PublicBookingTicketTypeOptionData>  $ticket_types  Types this booking has tickets of, at their price when it was made.
     * @param  array<string, int>  $ticket_quantities  By ticket type id.
     */
    public function __construct(
        public string $id,
        public PublicBookingStatus $status,
        public string $trip_id,
        public int $total_tickets,
        public string $contact_name,
        public string $contact_email,
        /** End of the hold while the guest confirms their email address; null once confirmed. */
        public ?string $confirmation_expires_at,
        public PublicBookingCancelPreviewData $summary,
        public array $ticket_types,
        public array $ticket_quantities,
        /** Proves later that the request comes from the device that booked. Only in the answer to the booking itself. */
        public ?string $guest_token = null,
    ) {}

    /**
     * @param  Booking  $booking  With {@see CancelPublicBookingAction::PREVIEW_RELATIONS}.
     */
    public static function forBooking(
        Booking $booking,
        PublicBookingCancelPreviewData $summary,
        #[\SensitiveParameter] ?string $guestToken = null,
    ): self {
        return new self(
            id: (string) $booking->getKey(),
            status: PublicBookingStatus::of($booking),
            trip_id: (string) $booking->trip_id,
            total_tickets: $booking->bookingTickets->count(),
            contact_name: (string) $booking->contact_name,
            contact_email: (string) $booking->contact_email,
            confirmation_expires_at: $booking->confirmation_expires_at?->toIso8601String(),
            summary: $summary,
            ticket_types: PublicBookingTicketTypeOptionData::forBooking($booking),
            ticket_quantities: $booking->bookingTickets->countBy('ticket_type_id')->all(),
            guest_token: $guestToken,
        );
    }
}
