<?php

namespace App\Support\Bookings;

use App\Models\Booking;
use App\Models\Trip;
use App\Support\BookingMailFormatter;
use Carbon\CarbonImmutable;

/**
 * What a booking was before a change, to tell its guest what is different. Read from the database, so take it
 * before anything is written.
 */
final readonly class BookingSnapshot
{
    /**
     * Whole rows: others read more of them from the same booking.
     *
     * @var list<string>
     */
    private const array RELATIONS = [
        'trip.product',
        'bookingTickets.ticketType',
    ];

    /**
     * @param  array<string, int>  $quantities  By ticket type id.
     */
    public function __construct(
        public ?CarbonImmutable $departure,
        public ?string $productName,
        public array $quantities,
        public string $ticketSummary,
        public bool $isCancelled,
    ) {}

    /**
     * Null when the booking does not exist yet.
     */
    public static function of(string $bookingId): ?self
    {
        $booking = Booking::withTrashed()->find($bookingId);

        return $booking === null ? null : self::fromBooking($booking);
    }

    /**
     * @return array<string, self> By booking id, for the confirmed bookings of the trip.
     */
    public static function ofTrip(Trip $trip): array
    {
        return $trip->bookings()
            ->whereNull('confirmation_expires_at')
            ->with(self::RELATIONS)
            ->get()
            ->mapWithKeys(static fn (Booking $booking): array => [(string) $booking->getKey() => self::fromBooking($booking)])
            ->all();
    }

    /**
     * @param  array{departure: ?string, productName: ?string, quantities: array<string, int>, ticketSummary: string, isCancelled: bool}  $values  From its JSON.
     */
    public static function fromArray(array $values): self
    {
        return new self(...[
            ...$values,
            'departure' => $values['departure'] === null ? null : CarbonImmutable::parse($values['departure']),
        ]);
    }

    public function hasOtherDepartureThan(Booking $booking): bool
    {
        return $this->departure !== null && $this->departure->notEqualTo(self::fromBooking($booking)->departure);
    }

    public function hasOtherProductThan(Booking $booking): bool
    {
        return (string) $this->productName !== '' && $this->productName !== self::fromBooking($booking)->productName;
    }

    /**
     * Without any ticket before, the booking was still being entered: there is nothing to compare.
     */
    public function hasOtherTicketsThan(Booking $booking): bool
    {
        // Loose: the order of the types does not matter.
        return $this->quantities !== [] && $this->quantities != self::fromBooking($booking)->quantities;
    }

    private static function fromBooking(Booking $booking): self
    {
        $booking->loadMissing(self::RELATIONS);

        return new self(
            departure: $booking->trip?->scheduled_departure_at?->toImmutable(),
            productName: $booking->trip?->product?->name,
            quantities: $booking->bookingTickets->countBy('ticket_type_id')->all(),
            ticketSummary: BookingMailFormatter::formatTicketSummary($booking),
            isCancelled: $booking->trashed(),
        );
    }
}
