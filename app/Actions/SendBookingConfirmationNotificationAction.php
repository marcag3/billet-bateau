<?php

namespace App\Actions;

use App\Models\Booking;
use App\Notifications\BookingConfirmationNotification;
use App\Support\AppLocale;
use App\Support\BookingMailFormatter;
use Illuminate\Support\Facades\Notification;
use Lorisleiva\Actions\Concerns\AsAction;

/**
 * Tells the guest that their booking is confirmed, with the calendar file and the cancellation link.
 */
final class SendBookingConfirmationNotificationAction
{
    use AsAction;

    public function handle(Booking $booking): void
    {
        if ($booking->contact_email === null || trim($booking->contact_email) === '') {
            return;
        }

        // On a copy: these relations have only the columns that the email needs, and the caller may read others.
        $booking = $booking->withoutRelations()->load(BookingMailFormatter::RELATIONS);

        Notification::route('mail', $booking->contact_email)
            ->notify(
                (new BookingConfirmationNotification($booking))
                    ->locale(AppLocale::normalize($booking->contact_locale)),
            );
    }
}
