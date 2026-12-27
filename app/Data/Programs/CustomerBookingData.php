<?php

namespace App\Data\Programs;

use App\Models\Booking;
use App\Support\Bookings\GuestBookingRights;
use App\Support\Bookings\TripTicketConstraints;
use Illuminate\Database\Eloquent\Collection;
use Spatie\LaravelData\Data;

/**
 * A booking as its guest sees it in their account.
 */
final class CustomerBookingData extends Data
{
    /**
     * @param  'pending'|'upcoming'|'past'|'cancelled'  $status  Pending while the guest has not confirmed it.
     * @param  string|null  $block_reason  Why the guest can no longer change it, null while they can.
     * @param  string|null  $confirmation_expires_at  Until when a pending booking keeps its seats, null for the others.
     * @param  list<PublicBookingTicketTypeOptionData>  $ticket_types  Types this booking has tickets of.
     * @param  array<string, int>  $ticket_quantities  By ticket type id.
     * @param  array<string, BookingTotalData>  $ticket_prices  What one ticket of each type cost, by ticket type id. See {@see BookingTotalData::ticketPrices()}.
     * @param  BookingTotalData|null  $total  Null when it is not known, or not to be paid.
     * @param  int  $min_tickets  The fewest tickets the guest can keep without cancelling.
     */
    public function __construct(
        public string $status,
        public ?string $block_reason,
        public ?string $confirmation_expires_at,
        public GuestBookingSummaryData $summary,
        public array $ticket_types,
        public array $ticket_quantities,
        public array $ticket_prices,
        public ?BookingTotalData $total,
        public int $min_tickets,
    ) {}

    /**
     * Loads what all of them need at once.
     *
     * @param  Collection<int, Booking>  $bookings
     * @return list<self> In the same order.
     */
    public static function forBookings(Collection $bookings): array
    {
        GuestBookingRights::loadFor($bookings);
        GuestBookingSummaryData::loadFor($bookings);

        return array_values($bookings->map(self::forBooking(...))->all());
    }

    private static function forBooking(Booking $booking): self
    {
        $tickets = $booking->bookingTickets;
        $hasDeparted = $booking->trip === null || $booking->trip->scheduled_departure_at->isPast();

        return new self(
            status: match (true) {
                $booking->trashed() => 'cancelled',
                ! $booking->isConfirmed() => 'pending',
                $hasDeparted => 'past',
                default => 'upcoming',
            },
            block_reason: $booking->trashed() ? 'cancelled' : GuestBookingRights::blockReason($booking),
            confirmation_expires_at: $booking->confirmation_expires_at?->toIso8601String(),
            summary: GuestBookingSummaryData::forBooking($booking),
            ticket_types: PublicBookingTicketTypeOptionData::forBooking($booking),
            ticket_quantities: $tickets->countBy('ticket_type_id')->all(),
            ticket_prices: BookingTotalData::ticketPrices($booking),
            total: BookingTotalData::forBooking($booking),
            min_tickets: ($booking->trip === null ? null : TripTicketConstraints::forTrip($booking->trip))
                ?->minimumToKeep($tickets->count()) ?? 1,
        );
    }
}
