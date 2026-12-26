<?php

namespace App\Support\Bookings;

use App\Models\Booking;
use App\Models\CheckIn;
use App\Models\Passenger;
use App\Models\Trip;
use App\Models\Voyage;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Validation\ValidationException;

/**
 * The booking of someone who boarded, whatever happened to it while their device was offline: it may
 * have been cancelled or moved to another trip. They stay on the manifest either way.
 */
final class BoardedBooking
{
    /**
     * Must run inside a transaction, once the user is known to manage the voyage. Takes the locks in the
     * order of {@see GuestBookingLock}, so that a guest cancelling or moving at the same moment waits or
     * is waited for, then reads the voyage again.
     *
     * @throws ValidationException
     */
    public static function lock(string $bookingId, Voyage $voyage): Booking
    {
        if ($voyage->trip_id === null) {
            throw ValidationException::withMessages([
                'booking_id' => __('Bookings can only be linked on departures tied to a trip.'),
            ]);
        }

        Trip::query()->whereKey($voyage->trip_id)->lockForUpdate()->first(['id']);
        $booking = Booking::withTrashed()->whereKey($bookingId)->lockForUpdate()->first();
        $voyage->refresh();

        if ($booking === null) {
            throw ValidationException::withMessages([
                'booking_id' => __('The selected booking is invalid.'),
            ]);
        }

        if ((string) $booking->program_id !== (string) $voyage->program_id) {
            throw ValidationException::withMessages([
                'booking_id' => __('The booking must belong to the same program as this departure.'),
            ]);
        }

        return $booking;
    }

    /**
     * Whoever boarded before the booking moved stays on the manifest of the previous trip, without the
     * booking: its tickets can then board on the new trip. Boarding after the move gives the same result.
     *
     * @return bool Whether someone had boarded.
     */
    public static function leavePreviousTrips(Booking $booking): bool
    {
        $onAnotherTrip = static fn (Builder $query): Builder => $query->whereNot('trip_id', $booking->trip_id);

        CheckIn::query()->whereBelongsTo($booking)->whereHas('voyage', $onAnotherTrip)->delete();

        return Passenger::query()
            ->whereBelongsTo($booking)
            ->whereHas('voyage', $onAnotherTrip)
            ->update(['booking_id' => null, 'booking_ticket_id' => null, 'check_in_id' => null]) > 0;
    }
}
