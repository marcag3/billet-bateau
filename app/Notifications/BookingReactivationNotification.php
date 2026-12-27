<?php

namespace App\Notifications;

use App\Models\Booking;
use App\Notifications\Concerns\QueuedBookingMail;
use App\Support\BookingMail;
use App\Support\BookingMailFormatter;
use Illuminate\Contracts\Queue\ShouldQueueAfterCommit;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

class BookingReactivationNotification extends Notification implements ShouldQueueAfterCommit
{
    use QueuedBookingMail;

    public function __construct(
        public Booking $booking,
    ) {}

    /**
     * Read when the email leaves: a late try must not announce a booking that was cancelled again since.
     */
    public function shouldSend(object $notifiable, string $channel): bool
    {
        return $this->booking->fresh()?->trashed() === false;
    }

    public function toMail(object $notifiable): MailMessage
    {
        $mail = new BookingMail($this->booking);

        return $mail->active(
            __('Réactivation confirmée — :program', ['program' => $mail->programName]),
            BookingMailFormatter::literalLine('Votre réservation pour :program est de nouveau active.', ['program' => $mail->programName]),
        );
    }
}
