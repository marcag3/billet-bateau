<?php

namespace App\Actions;

use App\Models\Booking;
use App\Notifications\BookingConfirmationNotification;
use App\Support\AppLocale;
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

        $booking->load([
            'program:id,name,email_signature,line_1,line_2,city,postal_code,country,timezone',
            'trip:id,scheduled_departure_at,product_id',
            'trip.product:id,name,description,water_route_id',
            'trip.product.waterRoute:id,duration_minutes',
            'bookingTickets.ticketType:id,title,price_cents,is_pay_what_you_can',
        ]);

        Notification::route('mail', $booking->contact_email)
            ->notify(
                (new BookingConfirmationNotification($booking))
                    ->locale(AppLocale::normalize($booking->contact_locale)),
            );
    }
}
