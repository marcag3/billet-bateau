<?php

namespace App\Actions;

use App\Models\ProgramInvitation;
use App\Models\User;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Gives a staff account its new address. The caller is signed in to that account and holds the link sent to
 * the address: someone who opens a link they never asked for cannot give their address to another account.
 */
final class ConfirmEmailChangeAction
{
    /**
     * @throws ValidationException
     */
    public function handle(User $user, #[\SensitiveParameter] string $token): User
    {
        try {
            return DB::transaction(fn (): User => $this->apply(
                User::query()->whereKey($user->getKey())->lockForUpdate()->firstOrFail(),
                $token,
            ));
        } catch (UniqueConstraintViolationException) {
            $this->refuseTakenAddress();
        }
    }

    private function apply(User $user, #[\SensitiveParameter] string $token): User
    {
        $newEmail = $user->currentPendingEmail();

        if ($newEmail === null || ! hash_equals((string) $user->pending_email_token_hash, User::hashEmailToken($token))) {
            throw ValidationException::withMessages([
                'token' => [__('This link no longer works. Use the one in the latest email, or change your address again in your profile.')],
            ]);
        }

        if (User::query()->where('email', $newEmail)->exists()) {
            $this->refuseTakenAddress();
        }

        if (ProgramInvitation::hasPendingInvitationForEmail($newEmail)) {
            throw ValidationException::withMessages([
                'email' => [__('This email address has a pending program invitation.')],
            ]);
        }

        $user->forceFill([
            'email' => $newEmail,
            'email_verified_at' => now(),
            ...User::NO_PENDING_EMAIL,
        ])->save();

        return $user;
    }

    private function refuseTakenAddress(): never
    {
        throw ValidationException::withMessages([
            'email' => [__('Another account already uses this address.')],
        ]);
    }
}
