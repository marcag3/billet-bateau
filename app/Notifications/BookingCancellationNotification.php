<?php

namespace App\Notifications;

use App\Enums\BookingCancelledBy;
use App\Models\Booking;
use App\Notifications\Concerns\QueuedBookingMail;
use App\Support\BookingMail;
use App\Support\BookingMailFormatter;
use Illuminate\Contracts\Queue\ShouldQueueAfterCommit;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * The guest or staff cancelled the booking, and not the trip: see {@see TripCancellationNotification}. The email
 * says which of the two did.
 */
class BookingCancellationNotification extends Notification implements ShouldQueueAfterCommit
{
    use QueuedBookingMail;

    public function __construct(
        public Booking $booking,
    ) {}

    /**
     * Read when the email leaves: staff may have brought the booking back since. A guest who cancelled gets
     * their receipt even late.
     */
    public function shouldSend(object $notifiable, string $channel): bool
    {
        $booking = $this->booking->fresh();

        if ($booking?->trashed() !== true) {
            return false;
        }

        return $booking->cancelled_by !== BookingCancelledBy::Staff
            || (! $booking->isCancelledWithTrip() && $booking->isAwaitingDeparture());
    }

    public function toMail(object $notifiable): MailMessage
    {
        $mail = new BookingMail($this->booking);
        $isByStaff = $this->booking->cancelled_by === BookingCancelledBy::Staff;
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
