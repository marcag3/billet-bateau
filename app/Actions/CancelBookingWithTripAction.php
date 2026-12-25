<?php

namespace App\Actions;

use App\Enums\BookingCancelledBy;
use App\Models\Booking;
use App\Models\Voyage;
use Lorisleiva\Actions\Concerns\AsAction;

/**
 * Cancels a booking because its trip is, so that restoring the trip brings it back. Must run under the
 * lock of the trip.
 */
final class CancelBookingWithTripAction
{
    use AsAction;

    public function handle(Booking $booking, Voyage $voyage): void
    {
        $booking->cancelled_by = BookingCancelledBy::Staff;
        $booking->cancelled_by_voyage_id = $voyage->getKey();
        $booking->save();
        $booking->delete();
    }
}
