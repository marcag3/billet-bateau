<?php

namespace App\Actions;

use App\Models\User;
use DateTimeInterface;
use Illuminate\Auth\Notifications\ResetPassword;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Password;
use Lorisleiva\Actions\Concerns\AsAction;

/**
 * Emails the link to choose a new password. Dispatched as a job for every request, so that the response says nothing,
 * not even by its timing, about whether the address has an account. The job creates the token itself, so that no token
 * is ever written to the queue.
 */
final class SendPasswordResetLinkAction
{
    use AsAction;

    /** @var list<int> */
    public array $jobBackoff = [30, 120, 300, 900];

    public function handle(string $email, string $locale): void
    {
        // An email that does not leave takes its token back: the next try would otherwise find it, and wait for a minute
        // between two links.
        DB::transaction(static fn (): string => Password::sendResetLink(
            ['email' => $email],
            static function (User $user, #[\SensitiveParameter] string $token) use ($locale): void {
                $user->notify((new ResetPassword($token))->locale($locale));
            },
        ));
    }

    /**
     * Later, the person has given up or asked again.
     */
    public function getJobRetryUntil(): DateTimeInterface
    {
        return now()->addHour();
    }
}
