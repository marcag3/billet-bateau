<?php

namespace App\Actions;

use App\Models\Booking;
use App\Notifications\BookingModifiedNotification;
use App\Support\AppLocale;
use Illuminate\Support\Facades\Notification;
use Lorisleiva\Actions\Concerns\AsAction;

/**
 * Tells the guest that their booking changed, with its saved state. Call it once per request or upload
 * batch, after the last change.
 */
final class SendBookingModifiedNotificationAction
{
    use AsAction;

    public function handle(string $bookingId): void
    {
        $booking = Booking::query()
            ->whereKey($bookingId)
            ->with([
                'program:id,name,email_signature,line_1,line_2,city,postal_code,country,timezone',
                'trip:id,scheduled_departure_at,product_id',
                'trip.product:id,name,description,water_route_id',
                'trip.product.waterRoute:id,duration_minutes',
                'bookingTickets.ticketType:id,title',
            ])
            ->first();

        if ($booking === null || ! $booking->isConfirmed()) {
            return;
        }

        if ($booking->contact_email === null || trim($booking->contact_email) === '') {
            return;
        }

        Notification::route('mail', $booking->contact_email)
            ->notify(
                (new BookingModifiedNotification($booking))
                    ->locale(AppLocale::normalize($booking->contact_locale)),
            );
    }
}
