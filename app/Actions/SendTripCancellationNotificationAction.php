<?php

namespace App\Actions;

use App\Models\Booking;
use App\Notifications\TripCancellationNotification;
use App\Support\BookingMail;
use Lorisleiva\Actions\Concerns\AsAction;

/**
 * Tells the guest that staff cancelled the trip, and their booking with it. Nobody expected a booking that was not
 * confirmed in time: its guest gets no email.
 */
final class SendTripCancellationNotificationAction
{
    use AsAction;

    public function handle(Booking $booking): void
    {
        if (! $booking->isConfirmationExpired()) {
            BookingMail::send($booking, new TripCancellationNotification($booking));
        }
    }
}
