<?php

namespace App\Http\Controllers\Api;

use App\Actions\PublicBookingHoldAction;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

/**
 * For the device that booked. Its secret travels in the request body, never in the URL.
 */
class PublicBookingHoldController extends Controller
{
    public function show(Request $request, PublicBookingHoldAction $action): JsonResponse
    {
        return response()->json(['data' => $action->show($this->token($request))]);
    }

    public function resend(Request $request, PublicBookingHoldAction $action): JsonResponse
    {
        return response()->json(['data' => $action->resend($this->token($request))]);
    }

    public function correctEmail(Request $request, PublicBookingHoldAction $action): JsonResponse
    {
        $validated = $request->validate(['contact_email' => ['required', 'string', 'email', 'max:255']]);

        return response()->json(['data' => $action->correctEmail(
            $this->token($request),
            $validated['contact_email'],
            Auth::guard('customer')->user(),
        )]);
    }

    private function token(Request $request): string
    {
        return $request->validate(['token' => ['required', 'string', 'max:255']])['token'];
    }
}
