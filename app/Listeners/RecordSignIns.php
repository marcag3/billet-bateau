<?php

namespace App\Listeners;

use App\Support\Auth\SignIns;
use Illuminate\Auth\Events\Login;
use Illuminate\Auth\Events\Logout;

/**
 * « Remember me » signs people in by itself, inside Laravel: only its events see every sign-in.
 */
final class RecordSignIns
{
    public function handleSignIn(Login $event): void
    {
        SignIns::begin($event->guard, $event->remember);
    }

    public function handleSignOut(Logout $event): void
    {
        $event->guard === 'web' ? SignIns::endAll() : SignIns::end($event->guard);
    }
}
