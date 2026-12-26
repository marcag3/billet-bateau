<?php

namespace App\Actions;

use App\Models\Booking;
use App\Notifications\TripCancellationNotification;
use App\Support\AppLocale;
use Illuminate\Support\Facades\Notification;
use Lorisleiva\Actions\Concerns\AsAction;

/**
 * Tells the guest that staff cancelled the trip, and their booking with it. Nobody expected a booking that was not
 * confirmed in time: its guest gets no email.
 */
final class SendTripCancellationNotificationAction
{
    use AsAction;

    /** Load them first when there are many bookings. */
    public const array RELATIONS = [
        'program:id,name,slug,is_active,end_date,email_signature,line_1,line_2,city,postal_code,country,timezone',
        'trip:id,scheduled_departure_at,product_id',
        'trip.product:id,name,description,banner_object_key,boat_type_id,water_route_id',
        'trip.product.waterRoute:id,duration_minutes',
        'trip.product.boatType:id,banner_object_key',
        'bookingTickets.ticketType:id,title',
        'cancelledByVoyage:id,cancellation_reason',
    ];

    public function handle(Booking $booking): void
    {
        if ($booking->contact_email === null || trim($booking->contact_email) === '' || $booking->isConfirmationExpired()) {
            return;
        }

        $booking->loadMissing(self::RELATIONS);

        Notification::route('mail', $booking->contact_email)
            ->notify(
                (new TripCancellationNotification($booking))
                    ->locale(AppLocale::normalize($booking->contact_locale)),
            );
    }
}
