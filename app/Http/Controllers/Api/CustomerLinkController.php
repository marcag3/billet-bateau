<?php

namespace App\Http\Controllers\Api;

use App\Actions\SendCustomerLoginLinkAction;
use App\Actions\UseCustomerLinkAction;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

/**
 * Links sent to a customer's email address. The token travels in the request body, never in the URL.
 */
class CustomerLinkController extends Controller
{
    public function send(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'email' => ['required', 'string', 'email', 'max:255'],
            'locale' => ['sometimes', 'nullable', 'string', 'in:en,fr'],
        ]);

        SendCustomerLoginLinkAction::dispatch($validated['email'], $validated['locale'] ?? null);

        return response()->json([], 202);
    }

    public function preview(Request $request, UseCustomerLinkAction $action): JsonResponse
    {
        return response()->json($action->preview($this->token($request)));
    }

    public function use(Request $request, UseCustomerLinkAction $action): JsonResponse
    {
        $customer = $action->handle($this->token($request));

        Auth::guard('customer')->login($customer);
        $request->session()->regenerate();

        return response()->json(CustomerSessionController::payload($customer));
    }

    private function token(Request $request): string
    {
        return $request->validate(['token' => ['required', 'string', 'max:255']])['token'];
    }
}
