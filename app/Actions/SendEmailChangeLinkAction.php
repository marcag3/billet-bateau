<?php

namespace App\Actions;

use App\Models\User;
use App\Notifications\ConfirmNewEmailNotification;
use Carbon\CarbonInterface;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Lorisleiva\Actions\Concerns\AsAction;

/**
 * Emails the link that confirms the new address of a staff account. Dispatched as a job, which creates the token itself
 * so that no token is ever written to the queue.
 */
final class SendEmailChangeLinkAction
{
    use AsAction;

    /** @var list<int> */
    public array $jobBackoff = [30, 120, 300, 900];

    public bool $jobDeleteWhenMissingModels = true;

    /**
     * @param  CarbonInterface  $expiresAt  Tells this request from another one for the same address.
     */
    public function handle(User $user, string $newEmail, CarbonInterface $expiresAt, string $locale): void
    {
        $token = Str::random(64);

        // Cancelled, confirmed, replaced or expired since: the row no longer holds this request.
        $isCurrent = $expiresAt->isFuture() && User::query()
            ->whereKey($user->getKey())
            ->where('pending_email', $newEmail)
            ->where('pending_email_expires_at', $expiresAt)
            ->update(['pending_email_token_hash' => User::hashEmailToken($token)]) === 1;

        if (! $isCurrent) {
            return;
        }

        Notification::route('mail', $newEmail)->notify(
            (new ConfirmNewEmailNotification(
                $user->name,
                url('/app/confirm-email/'.$token),
                (int) ceil(now()->diffInMinutes($expiresAt)),
            ))->locale($locale),
        );
    }

    public function getJobRetryUntil(User $user, string $newEmail, CarbonInterface $expiresAt): CarbonInterface
    {
        return $expiresAt;
    }
}
