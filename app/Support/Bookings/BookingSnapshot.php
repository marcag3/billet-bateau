<?php

namespace App\Support\Bookings;

use App\Models\Booking;
use App\Support\BookingMailFormatter;
use Carbon\CarbonImmutable;

/**
 * What a booking was before a change, to tell its guest what is different. Read from the database, so take it
 * before anything is written.
 */
final readonly class BookingSnapshot
{
    /**
     * @param  array<string, int>  $quantities  By ticket type id.
     */
    public function __construct(
        public ?CarbonImmutable $departure,
        public ?string $productName,
        public array $quantities,
        public string $ticketSummary,
    ) {}

    /**
     * Null when the booking does not exist yet.
     */
    public static function of(string $bookingId): ?self
    {
        $booking = Booking::withTrashed()
            ->with(['trip:id,scheduled_departure_at,product_id', 'trip.product:id,name', 'bookingTickets.ticketType:id,title'])
            ->find($bookingId);

        return $booking === null ? null : self::fromLoaded($booking);
    }

    public function hasOtherDepartureThan(Booking $booking): bool
    {
        return $this->departure !== null && $this->departure->notEqualTo(self::fromLoaded($booking)->departure);
    }

    public function hasOtherProductThan(Booking $booking): bool
    {
        return (string) $this->productName !== '' && $this->productName !== self::fromLoaded($booking)->productName;
    }

    /**
     * Without any ticket before, the booking was still being entered: there is nothing to compare.
     */
    public function hasOtherTicketsThan(Booking $booking): bool
    {
        // Loose: the order of the types does not matter.
        return $this->quantities !== [] && $this->quantities != self::fromLoaded($booking)->quantities;
    }

    private static function fromLoaded(Booking $booking): self
    {
        return new self(
            departure: $booking->trip?->scheduled_departure_at?->toImmutable(),
            productName: $booking->trip?->product?->name,
            quantities: $booking->bookingTickets->countBy('ticket_type_id')->all(),
            ticketSummary: BookingMailFormatter::formatTicketSummary($booking),
        );
    }
}
