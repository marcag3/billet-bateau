<?php

namespace App\Data\Programs;

use App\Models\Booking;
use App\Models\BookingTicket;
use Illuminate\Support\Collection;
use Spatie\LaravelData\Data;

/**
 * What tickets cost together, at the prices recorded when they were booked.
 */
final class BookingTotalData extends Data
{
    public function __construct(
        /** Of the tickets that have a set price. */
        public int $price_cents,
        public bool $has_pay_what_you_can,
        /** Staff set no price for some of the tickets. */
        public bool $has_unlisted_price,
    ) {}

    /**
     * Null rather than a guess when the price of a ticket was not recorded, and when the guest does not owe the
     * price of all the tickets that the booking lists: once it is cancelled, or a seat was given away.
     */
    public static function forBooking(Booking $booking): ?self
    {
        $tickets = $booking->bookingTickets;

        if ($booking->trashed() || $tickets->contains(static fn (BookingTicket $ticket): bool => $ticket->released_at !== null)) {
            return null;
        }

        return self::forTickets($tickets);
    }

    /**
     * What one ticket of each type cost. A type is left out when it was not recorded, or not the same for all its tickets.
     *
     * @return array<string, self> By ticket type id.
     */
    public static function ticketPrices(Booking $booking): array
    {
        return $booking->bookingTickets
            ->groupBy('ticket_type_id')
            ->map(static function (Collection $tickets): ?self {
                $prices = $tickets->unique(static fn (BookingTicket $ticket): string => json_encode([$ticket->price_cents, $ticket->is_pay_what_you_can], JSON_THROW_ON_ERROR));

                return $prices->count() === 1 ? self::forTickets($prices) : null;
            })
            ->filter()
            ->all();
    }

    public function isPaymentDue(): bool
    {
        return $this->price_cents > 0 || $this->has_pay_what_you_can || $this->has_unlisted_price;
    }

    /**
     * @param  Collection<int, BookingTicket>  $tickets
     */
    private static function forTickets(Collection $tickets): ?self
    {
        if ($tickets->isEmpty() || $tickets->contains(static fn (BookingTicket $ticket): bool => $ticket->is_pay_what_you_can === null)) {
            return null;
        }

        [$open, $others] = $tickets->partition(static fn (BookingTicket $ticket): bool => $ticket->is_pay_what_you_can === true);

        return new self(
            price_cents: (int) $others->sum('price_cents'),
            has_pay_what_you_can: $open->isNotEmpty(),
            has_unlisted_price: $others->contains(static fn (BookingTicket $ticket): bool => $ticket->price_cents === null),
        );
    }
}
