<?php

namespace App\Http\Controllers\Auth;

use App\Actions\ConfirmEmailChangeAction;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class EmailChangeController extends Controller
{
    public function confirm(Request $request, ConfirmEmailChangeAction $action): JsonResponse
    {
        $validated = $request->validate(['token' => ['required', 'string', 'max:255']]);

        return response()->json([
            'user' => $action->handle($request->user(), $validated['token'])->toSessionPayload(),
        ]);
    }
}
