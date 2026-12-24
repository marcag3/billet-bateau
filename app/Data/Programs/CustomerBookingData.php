<?php

namespace App\Data\Programs;

use App\Actions\CancelPublicBookingAction;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Support\Bookings\TripTicketConstraints;
use Spatie\LaravelData\Data;

/**
 * A booking as its guest sees it in their account.
 */
final class CustomerBookingData extends Data
{
    /**
     * @param  'upcoming'|'past'|'cancelled'  $status
     * @param  string|null  $block_reason  Why the guest can no longer change it, null while they can.
     * @param  list<PublicBookingTicketTypeOptionData>  $ticket_types  Types this booking has tickets of.
     * @param  array<string, int>  $ticket_quantities  By ticket type id.
     * @param  int  $min_tickets  The fewest tickets the guest can keep without cancelling.
     */
    public function __construct(
        public string $status,
        public ?string $block_reason,
        public PublicBookingCancelPreviewData $summary,
        public array $ticket_types,
        public array $ticket_quantities,
        public int $min_tickets,
    ) {}

    public static function fromModel(Booking $booking, CancelPublicBookingAction $cancelAction): self
    {
        $tickets = $booking->bookingTickets;
        $hasDeparted = $booking->trip === null || $booking->trip->scheduled_departure_at->isPast();

        return new self(
            status: match (true) {
                $booking->trashed() => 'cancelled',
                $hasDeparted => 'past',
                default => 'upcoming',
            },
            block_reason: $booking->trashed() ? 'cancelled' : $cancelAction->cancellationBlockReason($booking),
            summary: $cancelAction->toPreviewData($booking),
            ticket_types: $tickets
                ->map(static fn (BookingTicket $ticket) => $ticket->ticketType)
                ->unique('id')
                ->sortBy('title')
                ->map(static fn ($type): PublicBookingTicketTypeOptionData => PublicBookingTicketTypeOptionData::fromModel($type))
                ->values()
                ->all(),
            ticket_quantities: $tickets->countBy('ticket_type_id')->all(),
            min_tickets: ($booking->trip === null ? null : TripTicketConstraints::forTrip($booking->trip))
                ?->minimumToKeep($tickets->count()) ?? 1,
        );
    }
}
