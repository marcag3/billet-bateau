<?php

namespace App\Listeners;

use App\Support\Auth\SignIns;
use Illuminate\Auth\Events\Login;
use Illuminate\Auth\Events\Logout;

/**
 * « Remember me » signs people in by itself, inside Laravel: only its events see every sign-in.
 *
 * Not on `CurrentDeviceLogout`: Laravel also sends it for a session that holds an old password. A request that runs while
 * its person changes their password would then sign their device out.
 */
final class RecordSignIns
{
    public function handleSignIn(Login $event): void
    {
        SignIns::begin($event);
    }

    public function handleSignOut(Logout $event): void
    {
        $event->guard === 'web' ? SignIns::endAll() : SignIns::end($event->guard);
    }
}
