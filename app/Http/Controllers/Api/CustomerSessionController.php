<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Customer;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

class CustomerSessionController extends Controller
{
    public function show(): JsonResponse
    {
        return response()->json(self::payload(Auth::guard('customer')->user()));
    }

    /**
     * Staff signed in from the same browser stay signed in: only the customer leaves the session.
     */
    public function destroy(Request $request): JsonResponse
    {
        Auth::guard('customer')->logout();
        // The earlier id would keep them signed in.
        $request->session()->regenerate(destroy: true);

        return response()->json([], 204);
    }

    /**
     * @return array{customer: array{name: string, email: string}|null}
     */
    public static function payload(?Customer $customer): array
    {
        return [
            'customer' => $customer === null ? null : [
                'name' => $customer->name,
                'email' => $customer->email,
            ],
        ];
    }
}
