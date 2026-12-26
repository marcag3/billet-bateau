<?php

namespace App\Support\Bookings;

use App\Models\Booking;
use App\Models\Trip;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Validation\ValidationException;

/**
 * What a guest can still do with their booking, and otherwise why not. They can change or cancel it until they
 * board, their trip leaves or one of their seats is given away.
 *
 * It loads what it reads. {@see self::blockReason()} trusts the relations that are loaded already: use it to show the
 * answer. Before a change, use {@see self::assertCanChange()} or {@see self::currentBlockReason()}, which read
 * everything again: under the locks of {@see BookingLock}, a guest who has just boarded is then refused.
 */
final class GuestBookingRights
{
    /**
     * The trip and the tickets are whole: others read more of them from the same booking.
     *
     * @var list<string>
     */
    private const array RELATIONS = [
        'trip',
        'trip.voyages:id,trip_id,status',
        'checkIn:id,booking_id',
        'passengers:id,booking_id',
        'bookingTickets',
    ];

    /**
     * Loads at once what {@see self::blockReason()} reads, for a list.
     *
     * @param  Collection<int, Booking>  $bookings
     */
    public static function loadFor(Collection $bookings): void
    {
        $bookings->loadMissing(self::RELATIONS);
    }

    /**
     * Why the guest can no longer change or cancel the booking, null while they can.
     *
     * @return 'past_departure'|'checked_in'|'voyage_started'|'seat_released'|null
     */
    public static function blockReason(Booking $booking): ?string
    {
        $booking->loadMissing(self::RELATIONS);
        $trip = $booking->trip;

        if ($trip === null || $trip->scheduled_departure_at->isPast()) {
            return 'past_departure';
        }

        if ($booking->checkIn !== null || $booking->passengers->isNotEmpty()) {
            return 'checked_in';
        }

        if ($trip->voyages->contains(
            static fn ($voyage): bool => in_array($voyage->status, Trip::voyageStatusesBlockingPublicBooking(), true),
        )) {
            return 'voyage_started';
        }

        // Even one seat given away: the guest did not come in time, and the dock counts them as absent.
        if ($booking->bookingTickets->contains(static fn ($ticket): bool => $ticket->released_at !== null)) {
            return 'seat_released';
        }

        return null;
    }

    /**
     * The same as {@see self::blockReason()}, from what the database holds now.
     *
     * @return 'past_departure'|'checked_in'|'voyage_started'|'seat_released'|null
     */
    public static function currentBlockReason(Booking $booking): ?string
    {
        return self::blockReason($booking->load(self::RELATIONS));
    }

    /**
     * @throws ValidationException
     */
    public static function assertCanChange(Booking $booking): void
    {
        if (self::currentBlockReason($booking) !== null) {
            throw ValidationException::withMessages([
                'booking' => [__('This booking can no longer be changed.')],
            ]);
        }
    }
}
