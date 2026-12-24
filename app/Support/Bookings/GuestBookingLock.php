<?php

namespace App\Support\Bookings;

use App\Models\Booking;
use App\Models\Trip;
use App\Models\Voyage;
use Illuminate\Validation\ValidationException;

/**
 * Locks everything a guest's change to a booking depends on, and reads the booking again.
 *
 * Every writer takes these locks in the same order, to avoid deadlocks: the trips by id, the booking,
 * then the voyages. The voyages are only shared: staff updating one wait, or are waited for.
 */
final class GuestBookingLock
{
    /**
     * Must run inside a transaction. Refuses a booking that was cancelled, moved to another trip or
     * given to another address since it was read.
     *
     * @throws ValidationException
     */
    public static function acquire(Booking $booking, string $errorKey, ?string $targetTripId = null): Booking
    {
        $tripIds = array_values(array_filter([$booking->trip_id, $targetTripId]));

        Trip::query()->whereKey($tripIds)->orderBy('id')->lockForUpdate()->get(['id']);
        $locked = Booking::query()->whereKey($booking->getKey())->lockForUpdate()->first();
        Voyage::query()->whereIn('trip_id', $tripIds)->orderBy('id')->sharedLock()->get(['id']);

        if (
            $locked === null
            || $locked->trip_id !== $booking->trip_id
            || $locked->contact_email !== $booking->contact_email
        ) {
            throw ValidationException::withMessages([
                $errorKey => [__('This booking has just changed. Reload the page and try again.')],
            ]);
        }

        return $locked;
    }
}
