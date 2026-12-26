<?php

namespace App\Actions;

use App\Enums\BookingCancelledBy;
use App\Models\Booking;
use App\Notifications\BookingCancellationNotification;
use App\Support\AppLocale;
use App\Support\BookingMailFormatter;
use Illuminate\Support\Facades\Notification;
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
            ->with(BookingMailFormatter::RELATIONS)
            ->first();

        if (
            $booking === null
            || $booking->cancelled_by !== BookingCancelledBy::Staff
            || $booking->isCancelledWithTrip()
            || ! $booking->isConfirmed()
            || trim((string) $booking->contact_email) === ''
            || ! $booking->isAwaitingDeparture()
        ) {
            return;
        }

        Notification::route('mail', $booking->contact_email)
            ->notify(
                (new BookingCancellationNotification($booking))
                    ->locale(AppLocale::normalize($booking->contact_locale)),
            );
    }
}
