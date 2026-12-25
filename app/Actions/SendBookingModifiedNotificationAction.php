<?php

namespace App\Actions;

use App\Models\Booking;
use App\Notifications\BookingModifiedNotification;
use App\Support\AppLocale;
use App\Support\BookingMailFormatter;
use App\Support\Bookings\BookingSnapshot;
use Illuminate\Support\Facades\Notification;
use Lorisleiva\Actions\Concerns\AsAction;

/**
 * Tells the guest that their booking changed, with its saved state. Call it once per request or upload
 * batch, after the last change, with what the booking was before the first one if it is known.
 */
final class SendBookingModifiedNotificationAction
{
    use AsAction;

    public function handle(string $bookingId, ?BookingSnapshot $before = null): void
    {
        $booking = Booking::query()
            ->whereKey($bookingId)
            ->with(BookingMailFormatter::RELATIONS)
            ->first();

        if ($booking === null || ! $booking->isConfirmed()) {
            return;
        }

        if ($booking->contact_email === null || trim($booking->contact_email) === '') {
            return;
        }

        Notification::route('mail', $booking->contact_email)
            ->notify(
                (new BookingModifiedNotification($booking, $before))
                    ->locale(AppLocale::normalize($booking->contact_locale)),
            );
    }
}
