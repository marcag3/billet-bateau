<?php

namespace App\Data\Programs;

use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\TicketType;
use Spatie\LaravelData\Data;

final class PublicBookingTicketTypeOptionData extends Data
{
    public function __construct(
        public string $id,
        public string $title,
        public ?int $price_cents,
        public bool $is_pay_what_you_can,
        public int $min_per_purchase,
        public ?int $max_per_purchase,
        public ?string $depends_on_ticket_type_id,
        public ?int $max_per_reference_ticket,
    ) {}

    /**
     * The types that the booking has tickets of, at their price of today. {@see BookingTotalData} has what the guest pays.
     *
     * @return list<self>
     */
    public static function forBooking(Booking $booking): array
    {
        return $booking->bookingTickets
            ->map(static fn (BookingTicket $ticket) => $ticket->ticketType)
            ->unique('id')
            ->sortBy('title')
            ->map(static fn ($type): self => self::fromModel($type))
            ->values()
            ->all();
    }

    public static function fromModel(TicketType $ticketType): self
    {
        return new self(
            id: (string) $ticketType->getKey(),
            title: (string) $ticketType->title,
            price_cents: $ticketType->price_cents,
            is_pay_what_you_can: (bool) $ticketType->is_pay_what_you_can,
            min_per_purchase: (int) $ticketType->min_per_purchase,
            max_per_purchase: $ticketType->max_per_purchase,
            depends_on_ticket_type_id: $ticketType->depends_on_ticket_type_id,
            max_per_reference_ticket: $ticketType->max_per_reference_ticket,
        );
    }
}
