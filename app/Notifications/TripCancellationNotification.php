<?php

namespace App\Notifications;

use App\Models\Booking;
use App\Notifications\Concerns\KeepsLetter;
use App\Notifications\Concerns\OutlivesItsBooking;
use App\Support\BookingMail;
use App\Support\BookingMailFormatter;
use Illuminate\Contracts\Queue\ShouldQueueAfterCommit;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Staff cancelled the trip. When only the booking is cancelled, its guest gets {@see BookingCancellationNotification}.
 */
class TripCancellationNotification extends Notification implements KeepsLetter, ShouldQueueAfterCommit
{
    use OutlivesItsBooking;

    public function __construct(
        public ?Booking $booking,
    ) {}

    protected function isStillTrue(Booking $booking): bool
    {
        return $booking->isCancelledWithTrip();
    }

    protected function write(Booking $booking): MailMessage
    {
        $mail = new BookingMail($booking);
        $departure = $mail->departureDayAndTime();
        $reason = $booking->cancelledByVoyage?->cancellation_reason;

        return $mail->cancelled(
            $departure === null
                ? __('Votre sortie avec :program est annulée', ['program' => $mail->programName])
                : __('Votre sortie du :date à :time est annulée', $departure),
            [
                BookingMailFormatter::literalLine("Votre sortie avec :program n'aura pas lieu : l'équipe a dû l'annuler.", ['program' => $mail->programName]),
                ...($reason === null ? [] : [BookingMailFormatter::literalLine('Motif : :text', ['text' => $reason])]),
                __("Votre réservation est annulée aussi. Vous n'avez rien à faire."),
            ],
        );
    }
}
