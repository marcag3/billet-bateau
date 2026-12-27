<?php

namespace App\Notifications;

use App\Enums\DepartureReminder;
use App\Models\Booking;
use App\Support\BookingMail;
use App\Support\BookingMailFormatter;
use Illuminate\Bus\Queueable;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

class BookingDepartureReminderNotification extends Notification
{
    use Queueable;

    public function __construct(
        public Booking $booking,
        public DepartureReminder $reminder,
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

        return $this->reminder === DepartureReminder::Morning
            ? $mail->reminder(
                __("C'est aujourd'hui — votre sortie avec :program", ['program' => $mail->programName]),
                BookingMailFormatter::literalLine("Votre sortie avec :program est aujourd'hui.", ['program' => $mail->programName]),
            )
            : $mail->reminder(
                __('Rappel — votre réservation pour :program', ['program' => $mail->programName]),
                BookingMailFormatter::literalLine('Votre sortie avec :program approche.', ['program' => $mail->programName]),
            );
    }
}
