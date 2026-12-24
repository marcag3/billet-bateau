<?php

namespace App\Actions;

use App\Models\Booking;
use App\Models\CustomerLink;
use App\Notifications\ConfirmBookingEmailNotification;
use App\Support\AppLocale;
use Illuminate\Support\Facades\Notification;
use Lorisleiva\Actions\Concerns\AsAction;

/**
 * Emails the link that confirms a booking on hold. Dispatched as a job, which creates the token itself
 * so that no token is ever written to the queue.
 */
final class SendBookingEmailLinkAction
{
    use AsAction;

    /** @var list<int> */
    public array $jobBackoff = [30, 120];

    public function handle(Booking $booking): void
    {
        if ($booking->trashed() || $booking->isConfirmed() || $booking->isConfirmationExpired()) {
            return;
        }

        $booking->load([
            'program:id,name,email_signature,timezone',
            'trip:id,scheduled_departure_at,product_id',
            'trip.product:id,name',
            'bookingTickets.ticketType:id,title',
        ]);

        Notification::route('mail', $booking->contact_email)
            ->notify(
                (new ConfirmBookingEmailNotification(
                    $booking,
                    CustomerLink::issueUrl((string) $booking->contact_email, $booking->confirmation_expires_at, $booking),
                ))->locale(AppLocale::normalize($booking->contact_locale)),
            );
    }
}
