<?php

namespace App\Actions;

use App\Models\ProgramInvitation;
use App\Notifications\ProgramInvitationNotification;
use App\Support\MailRetries;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Lorisleiva\Actions\Concerns\AsAction;

/**
 * Emails the link of an invitation. Dispatched as a job, which creates the token itself so that no token is ever
 * written to the queue. Sent again, the email replaces the link of the one before.
 */
final class SendProgramInvitationAction
{
    use AsAction;

    public int $jobTries = MailRetries::TRIES;

    /** @var list<int> */
    public array $jobBackoff = MailRetries::BACKOFF;

    /** The program was deleted meanwhile. */
    public bool $jobDeleteWhenMissingModels = true;

    public function handle(ProgramInvitation $invitation, string $locale): void
    {
        if (! $invitation->isPending()) {
            return;
        }

        $token = Str::random(64);
        $invitation->update(['token_hash' => ProgramInvitation::hashToken($token)]);

        Notification::route('mail', $invitation->email)
            ->notify((new ProgramInvitationNotification($invitation->loadMissing('program'), $token))->locale($locale));
    }
}
