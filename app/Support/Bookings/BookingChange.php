<?php

namespace App\Support\Bookings;

use App\Models\Booking;
use Carbon\CarbonInterface;

/**
 * What a change by staff did to a booking, for whoever tells them and the guest about it.
 */
final readonly class BookingChange
{
    /**
     * @param  CarbonInterface|null  $previouslyCancelledAt  Null when the booking was active before.
     * @param  bool  $isConfirmed  By this change: staff who confirm, move or restore a booking vouch for the guest.
     * @param  bool  $isCancelledWithTrip  By this change, which put the booking on a cancelled trip.
     * @param  bool  $staysCancelledWithTrip  The trip was cancelled before, and the change does not take the booking off it.
     * @param  bool  $isGuestUnaware  The booking was cancelled with its trip while its confirmation was expired, so
     *                                without an email, and is confirmed now.
     * @param  bool  $hasLeftSomeoneAboard  Someone had boarded on the trip that the booking left.
     */
    public function __construct(
        public Booking $booking,
        public ?CarbonInterface $previouslyCancelledAt,
        public bool $isMoved,
        public bool $isRestored,
        public bool $isConfirmed,
        public bool $isCancelledWithTrip,
        public bool $staysCancelledWithTrip,
        public bool $isGuestUnaware,
        public bool $hasLeftSomeoneAboard,
    ) {}
}
