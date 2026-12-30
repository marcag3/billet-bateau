<?php

declare(strict_types=1);

namespace App\Support\Auth;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

final class StaffSession
{
    /**
     * To call just before signing someone in, once they proved who they are: the app may not know that someone else is
     * still signed in on this device. Their « remember me » cookie would sign them in again after the new session, so it
     * goes with what their session holds. They stay signed in on their other devices.
     */
    public static function endOnThisDevice(Request $request): void
    {
        $guard = Auth::guard('web');

        if ($guard->check()) {
            $guard->logoutCurrentDevice();
            SignIns::endAll();
            $request->session()->invalidate();
        }

        // Their session may be over while a copy of it is not.
        SignIns::end('web');
    }
}
