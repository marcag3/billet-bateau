<?php

namespace App\Http\Controllers\Auth;

use App\Actions\SendPasswordResetLinkAction;
use App\Http\Controllers\Controller;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Password;
use Illuminate\Validation\Rules\Password as PasswordRule;
use Illuminate\Validation\ValidationException;

class PasswordResetController extends Controller
{
    public function sendLink(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'email' => ['required', 'string', 'email'],
        ]);

        SendPasswordResetLinkAction::dispatch(User::normalizeEmail($validated['email']), app()->getLocale());

        return response()->json([
            'message' => __('If an account exists for that email, we sent a password reset link.'),
        ]);
    }

    public function reset(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'token' => ['required', 'string'],
            'email' => ['required', 'string', 'email'],
            'password' => ['required', 'string', 'confirmed', PasswordRule::defaults()],
        ]);

        $status = Password::reset(
            [
                'email' => User::normalizeEmail($validated['email']),
                'password' => $validated['password'],
                'password_confirmation' => $validated['password_confirmation'] ?? $request->input('password_confirmation'),
                'token' => $validated['token'],
            ],
            function (User $user, string $password): void {
                $user->forceFill([
                    'password' => Hash::make($password),
                    // The link was sent to the address: whoever holds it proves the address.
                    'email_verified_at' => $user->email_verified_at ?? now(),
                    ...User::NO_PENDING_EMAIL,
                ])->save();
            },
        );

        if ($status !== Password::PASSWORD_RESET) {
            throw ValidationException::withMessages([
                'email' => [__($status)],
            ]);
        }

        return response()->json([
            'message' => __('Your password has been reset.'),
        ]);
    }
}
