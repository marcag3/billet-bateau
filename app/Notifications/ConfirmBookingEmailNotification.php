<?php

namespace App\Notifications;

use App\Actions\SendBookingEmailLinkAction;
use App\Models\Booking;
use App\Support\BookingMail;
use App\Support\BookingMailFormatter;
use App\Support\ProgramTimezone;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Not queueable: the URL holds a token. {@see SendBookingEmailLinkAction} is the job.
 */
class ConfirmBookingEmailNotification extends Notification
{
    public function __construct(
        public Booking $booking,
        #[\SensitiveParameter] public string $url,
    ) {}

    /**
     * @return array<int, string>
     */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }

    public function toMail(object $notifiable): MailMessage
    {
        $mail = new BookingMail($this->booking);
        $message = $mail
            ->onHold(
                __('Confirmez votre réservation — :program', ['program' => $mail->programName]),
                BookingMailFormatter::literalLine('Il reste une étape : confirmez votre réservation pour :program.', ['program' => $mail->programName]),
            )
            ->action(__('Confirmer ma réservation'), $this->url);

        if ($this->booking->confirmation_expires_at !== null) {
            $message->line(__('Vos places sont retenues jusqu\'à :time. Ensuite, elles seront offertes à d\'autres.', [
                'time' => ProgramTimezone::formatTime($this->booking->confirmation_expires_at, app()->getLocale(), $this->booking->program),
            ]));
        }

        return $message->line(__('Si vous n\'avez pas fait cette réservation, ignorez ce courriel.'));
    }
}
