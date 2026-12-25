<?php

namespace App\Notifications;

use App\Actions\SendBookingEmailLinkAction;
use App\Models\Booking;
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
        $locale = app()->getLocale();
        $program = $this->booking->program;
        $programName = $program->name ?? __('Program');
        $productName = $this->booking->trip?->product?->name;

        $message = (new MailMessage)
            ->subject(__('Confirmez votre réservation — :program', ['program' => $programName]))
            ->greeting(BookingMailFormatter::greeting($this->booking->contact_name))
            ->line(BookingMailFormatter::literalLine('Il reste une étape : confirmez votre réservation pour :program.', ['program' => $programName]));

        if ($productName !== null && $productName !== '') {
            $message->line(BookingMailFormatter::literalLine('Sortie : :product', ['product' => $productName]));
        }

        $message
            ->line(__('Départ : :departure', [
                'departure' => ProgramTimezone::formatDeparture($this->booking->trip?->scheduled_departure_at, $locale, $program),
            ]))
            ->line(BookingMailFormatter::literalLine('Billets : :summary', ['summary' => BookingMailFormatter::formatTicketSummary($this->booking)]))
            ->lines(BookingMailFormatter::totalLines($this->booking))
            ->action(__('Confirmer ma réservation'), $this->url);

        if ($this->booking->confirmation_expires_at !== null) {
            $message->line(__('Vos places sont retenues jusqu\'à :time. Ensuite, elles seront offertes à d\'autres.', [
                'time' => ProgramTimezone::formatTime($this->booking->confirmation_expires_at, $locale, $program),
            ]));
        }

        return $message
            ->line(__('Si vous n\'avez pas fait cette réservation, ignorez ce courriel.'))
            ->salutation(BookingMailFormatter::formatSalutation($program));
    }
}
