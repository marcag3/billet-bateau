<?php

namespace App\Notifications;

use App\Actions\SendEmailChangeLinkAction;
use App\Support\BookingMailFormatter;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * To the new address of a staff account. Not queueable: the URL holds a token. {@see SendEmailChangeLinkAction} is the job.
 */
class ConfirmNewEmailNotification extends Notification
{
    public function __construct(
        public string $name,
        #[\SensitiveParameter] public string $url,
        public int $validMinutes,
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
            ->subject(__('Confirmez votre nouvelle adresse courriel'))
            ->greeting(BookingMailFormatter::greeting($this->name))
            ->line(__('Vous avez demandé que cette adresse devienne celle de votre compte. Il reste une étape : la confirmer.'))
            ->action(__('Confirmer mon adresse'), $this->url)
            ->line(__('Si la page vous demande de vous connecter, utilisez votre adresse actuelle.'))
            ->line(__('Ce lien fonctionne une seule fois, pendant :minutes minutes.', ['minutes' => $this->validMinutes]))
            ->line(__('Si vous n\'avez pas demandé ce lien, ignorez ce courriel.'))
            ->salutation(BookingMailFormatter::formatSalutation(null));
    }
}
