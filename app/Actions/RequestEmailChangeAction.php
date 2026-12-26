<?php

namespace App\Actions;

use App\Models\User;
use App\Notifications\ConfirmNewEmailNotification;
use App\Notifications\EmailChangeRequestedNotification;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;

/**
 * Emails a link to the new address of a staff account. The account keeps its address until
 * {@see ConfirmEmailChangeAction}. A newer request replaces the older one.
 */
final class RequestEmailChangeAction
{
    public const int VALID_MINUTES = 60;

    public function handle(User $user, string $newEmail): void
    {
        $newEmail = User::normalizeEmail($newEmail);
        $token = Str::random(64);

        $user->forceFill([
            'pending_email' => $newEmail,
            'pending_email_token_hash' => User::hashEmailToken($token),
            'pending_email_expires_at' => now()->addMinutes(self::VALID_MINUTES),
        ])->save();

        $locale = app()->getLocale();

        Notification::route('mail', $newEmail)->notify(
            (new ConfirmNewEmailNotification($user->name, url('/app/confirm-email/'.$token), self::VALID_MINUTES))->locale($locale),
        );
        // Now rather than once it is applied: the holder of the account can still cancel it.
        Notification::route('mail', $user->email)->notify(
            (new EmailChangeRequestedNotification($user->name, $newEmail))->locale($locale),
        );
    }
}
