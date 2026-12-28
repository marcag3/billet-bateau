<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Support\Auth\StaffSession;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\ValidationException;

class SessionController extends Controller
{
    public function store(Request $request): JsonResponse
    {
        $credentials = $request->validate([
            'email' => ['required', 'string', 'email'],
            'password' => ['required', 'string'],
            'remember' => ['sometimes', 'boolean'],
        ]);

        $endEarlierSession = static function () use ($request): bool {
            StaffSession::endOnThisDevice($request);

            return true;
        };

        if (! Auth::guard('web')->attemptWhen([
            'email' => User::normalizeEmail($credentials['email']),
            'password' => $credentials['password'],
        ], $endEarlierSession, (bool) ($credentials['remember'] ?? false))) {
            throw ValidationException::withMessages([
                'email' => [trans('auth.failed')],
            ]);
        }

        $request->session()->regenerate();

        return $this->me($request);
    }

    public function destroy(Request $request): JsonResponse
    {
        Auth::guard('web')->logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return response()->json([], 204);
    }

    public function me(Request $request): JsonResponse
    {
        $user = $request->user();

        if ($user === null) {
            return response()->json([
                'message' => __('Unauthenticated.'),
            ], 401);
        }

        return response()->json([
            'user' => $user->toSessionPayload(),
        ]);
    }
}
