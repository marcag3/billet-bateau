<?php

namespace App\Notifications;

use App\Enums\BookingCancelledBy;
use App\Models\Booking;
use App\Notifications\Concerns\KeepsLetter;
use App\Notifications\Concerns\OutlivesItsBooking;
use App\Support\BookingMail;
use App\Support\BookingMailFormatter;
use Illuminate\Contracts\Queue\ShouldQueueAfterCommit;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * The guest or staff cancelled the booking, and not the trip: see {@see TripCancellationNotification}. The email
 * says which of the two did.
 */
class BookingCancellationNotification extends Notification implements KeepsLetter, ShouldQueueAfterCommit
{
    use OutlivesItsBooking;

    public function __construct(
        public ?Booking $booking,
    ) {}

    /**
     * A guest who cancelled gets their receipt even late.
     */
    protected function isStillTrue(Booking $booking): bool
    {
        if (! $booking->trashed()) {
            return false;
        }

        return $booking->cancelled_by !== BookingCancelledBy::Staff
            || (! $booking->isCancelledWithTrip() && $booking->isAwaitingDeparture());
    }

    protected function write(Booking $booking): MailMessage
    {
        $mail = new BookingMail($booking);
        $isByStaff = $booking->cancelled_by === BookingCancelledBy::Staff;
        $departure = $mail->departureDayAndTime();

        return $mail->cancelled(
            $isByStaff && $departure !== null
                ? __('Votre réservation du :date à :time est annulée', $departure)
                : __('Annulation confirmée — :program', ['program' => $mail->programName]),
            [$isByStaff
                ? BookingMailFormatter::literalLine("L'équipe de :program a annulé votre réservation.", ['program' => $mail->programName])
                : BookingMailFormatter::literalLine('Votre réservation pour :program a été annulée.', ['program' => $mail->programName])],
        );
    }
}
