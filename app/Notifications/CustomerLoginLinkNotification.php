<?php

namespace App\Notifications;

use App\Actions\SendCustomerLoginLinkAction;
use App\Models\Customer;
use App\Support\BookingMailFormatter;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Not queueable: the URL holds a token. {@see SendCustomerLoginLinkAction} is the job.
 */
class CustomerLoginLinkNotification extends Notification
{
    public function __construct(
        public Customer $customer,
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
            ->subject(__('Votre lien de connexion'))
            ->greeting(__('Bonjour :name,', ['name' => $this->customer->name]))
            ->line(__('Utilisez ce bouton pour vous connecter et retrouver vos réservations.'))
            ->action(__('Me connecter'), $this->url)
            ->line(__('Ce lien fonctionne une seule fois, pendant :minutes minutes.', ['minutes' => $this->validMinutes]))
            ->line(__('Si vous n\'avez pas demandé ce lien, ignorez ce courriel.'))
            ->salutation(BookingMailFormatter::formatSalutation(null));
    }
}
