<?php

namespace App\Notifications;

use App\Support\BookingMailFormatter;
use App\Support\MailRetries;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * To the current address of a staff account, when someone asks to replace it.
 */
class EmailChangeRequestedNotification extends Notification implements ShouldQueue
{
    use Queueable;

    public int $tries = MailRetries::TRIES;

    /** @var list<int> */
    public array $backoff = MailRetries::BACKOFF;

    public function __construct(
        public string $name,
        public string $newEmail,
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
        return (new MailMessage)
            ->subject(__('L\'adresse courriel de votre compte va changer'))
            ->greeting(BookingMailFormatter::greeting($this->name))
            ->line(BookingMailFormatter::literalLine('La nouvelle adresse demandée pour votre compte est :email.', ['email' => $this->newEmail]))
            ->line(__('L\'adresse actuelle reste en place tant que la nouvelle n\'est pas confirmée.'))
            ->line(__('Si cette demande ne vient pas de vous, changez votre mot de passe maintenant : cela l\'annule.'))
            ->action(__('Changer mon mot de passe'), url('/app/profile'))
            ->salutation(BookingMailFormatter::formatSalutation(null));
    }
}
