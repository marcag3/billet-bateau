<?php

namespace App\Http\Controllers\Api;

use App\Data\Programs\CustomerPrefillData;
use App\Http\Controllers\Controller;
use App\Models\Program;
use Illuminate\Auth\AuthenticationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;

/**
 * What fills the booking form of the signed-in customer. Staff sessions count for nothing here.
 */
class CustomerPrefillController extends Controller
{
    public function show(Program $program): JsonResponse
    {
        $customer = Auth::guard('customer')->user() ?? throw new AuthenticationException(redirectTo: '/customer/login');

        return response()
            ->json(['data' => CustomerPrefillData::forCustomer($customer, $program)])
            ->header('Cache-Control', 'no-store, private');
    }
}
