<?php

namespace App\Actions;

use App\Models\User;
use App\Notifications\EmailChangeRequestedNotification;
use Illuminate\Support\Facades\Notification;

/**
 * Emails a link to the new address of a staff account. The account keeps its address until
 * {@see ConfirmEmailChangeAction}. A newer request replaces the older one. To call in a transaction: both emails are
 * queued with the change, and none is sent here.
 */
final class RequestEmailChangeAction
{
    public const int VALID_MINUTES = 60;

    public function handle(User $user, string $newEmail): void
    {
        $newEmail = User::normalizeEmail($newEmail);

        $user->forceFill([
            'pending_email' => $newEmail,
            // Until the job creates the one of the link. The link of an older request stops working now.
            'pending_email_token_hash' => null,
            'pending_email_expires_at' => now()->addMinutes(self::VALID_MINUTES),
        ])->save();

        $locale = app()->getLocale();

        SendEmailChangeLinkAction::dispatch($user, $newEmail, $user->pending_email_expires_at, $locale);
        // Now rather than once it is applied: the holder of the account can still cancel it.
        Notification::route('mail', $user->email)->notify(
            (new EmailChangeRequestedNotification($user->name, $newEmail))->locale($locale),
        );
    }
}
