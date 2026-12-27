<?php

namespace App\Actions;

use App\Enums\BookingCancelledBy;
use App\Models\Booking;
use App\Notifications\BookingCancellationNotification;
use App\Support\BookingMail;
use Lorisleiva\Actions\Concerns\AsAction;

/**
 * Tells the guest that staff cancelled their booking, and not the trip. A booking without a ticket was never
 * complete: its guest gets no email.
 */
final class SendBookingCancelledByStaffNotificationAction
{
    use AsAction;

    public function handle(string $bookingId): void
    {
        $booking = Booking::onlyTrashed()
            ->whereKey($bookingId)
            ->has('bookingTickets')
            ->first();

        if (
            $booking === null
            || $booking->cancelled_by !== BookingCancelledBy::Staff
            || $booking->isCancelledWithTrip()
            || ! $booking->isConfirmed()
            || ! $booking->isAwaitingDeparture()
        ) {
            return;
        }

        BookingMail::send($booking, new BookingCancellationNotification($booking));
    }
}
