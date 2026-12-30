<?php

namespace App\Notifications;

use App\Actions\SendProgramInvitationAction;
use App\Models\ProgramInvitation;
use App\Support\BookingMailFormatter;
use App\Support\ProgramTimezone;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Not queueable: it holds a token. {@see SendProgramInvitationAction} is the job.
 */
class ProgramInvitationNotification extends Notification
{
    public function __construct(
        public ProgramInvitation $invitation,
        #[\SensitiveParameter] public string $plainToken,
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
        $programName = $this->invitation->program->name ?? __('Program');
        $acceptUrl = url('/app/invite/'.$this->plainToken);
        $expiresLabel = ProgramTimezone::formatDateTime(
            $this->invitation->expires_at,
            $locale,
            $this->invitation->program,
        );

        return (new MailMessage)
            ->subject(__('You have been invited to manage :program', ['program' => $programName]))
            ->line(BookingMailFormatter::literalLine('You were invited to join :program as an administrator.', ['program' => $programName]))
            ->action(__('Accept invitation'), $acceptUrl)
            ->line(__('This invitation expires on :date.', ['date' => $expiresLabel]));
    }
}
