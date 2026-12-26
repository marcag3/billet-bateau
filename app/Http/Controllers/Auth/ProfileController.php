<?php

namespace App\Http\Controllers\Auth;

use App\Actions\RequestEmailChangeAction;
use App\Http\Controllers\Controller;
use App\Http\Requests\UpdatePasswordRequest;
use App\Http\Requests\UpdateProfileRequest;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

class ProfileController extends Controller
{
    /**
     * A new address waits until its holder confirms it.
     */
    public function update(UpdateProfileRequest $request, RequestEmailChangeAction $requestEmailChange): JsonResponse
    {
        $user = $request->user();
        $validated = $request->validated();

        DB::transaction(function () use ($request, $requestEmailChange, $user, $validated): void {
            $user->forceFill(['name' => $validated['name']])->save();

            if ($request->changesEmail()) {
                $requestEmailChange->handle($user, $validated['email']);
            }
        });

        return response()->json([
            'user' => $user->toSessionPayload(),
        ]);
    }

    public function updatePassword(UpdatePasswordRequest $request): JsonResponse
    {
        $user = $request->user();
        $validated = $request->validated();

        $user->forceFill([
            'password' => $validated['password'],
            ...User::NO_PENDING_EMAIL,
        ])->save();

        return response()->json([
            'message' => __('Your password has been changed.'),
        ]);
    }
}
