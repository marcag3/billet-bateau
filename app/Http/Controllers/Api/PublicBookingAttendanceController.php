<?php

namespace App\Http\Controllers\Api;

use App\Actions\ConfirmPublicBookingAttendanceAction;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;

class PublicBookingAttendanceController extends Controller
{
    public function show(string $token, ConfirmPublicBookingAttendanceAction $action): JsonResponse
    {
        return response()->json($action->preview($token));
    }

    public function confirm(string $token, ConfirmPublicBookingAttendanceAction $action): JsonResponse
    {
        return response()->json([
            'data' => $action->confirm($token),
        ]);
    }
}
