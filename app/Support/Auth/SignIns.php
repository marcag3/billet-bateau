<?php

declare(strict_types=1);

namespace App\Support\Auth;

use Illuminate\Auth\Events\Login;
use Illuminate\Auth\SessionGuard;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Cookie;
use Illuminate\Support\Str;

/**
 * A device may leave several copies of its session on the server: a request that ends after the sign-out stores its own
 * again, and requests that arrive together with only « remember me » each open one. So each sign-in has an id, which all
 * its sessions hold, and signing out records that it ended: none of them opens anything any more. The other devices of
 * the person have their own sign-ins.
 *
 * A session from before these ids holds none, and stays valid until it ends by itself.
 */
final class SignIns
{
    /** Staff and a customer may both be signed in from the same browser, each with their own sign-in. */
    private const array GUARDS = ['web', 'customer'];

    /**
     * To call when Laravel says that someone signed in. « Remember me » goes on with the sign-in of its cookie, even one
     * that ended meanwhile: a request that it opened just before the sign-out ends with it. Whoever signs in by themselves
     * gets a new one, and ends what is left of the one before in this browser.
     */
    public static function begin(Login $event): void
    {
        $guard = self::guard($event->guard);
        $name = self::name($event->guard);
        // `viaRemember()` alone also says yes once « remember me » failed on an old password. Its user is there before
        // the event, unlike the one who signs in by themselves.
        $isByRememberMe = $guard->viaRemember() && $guard->getUser() === $event->user;
        $id = $isByRememberMe ? $guard->getRequest()->cookies->get($name) : null;

        if (! $isByRememberMe) {
            self::end($event->guard);
        }

        if (! is_string($id)) {
            $id = Str::random(40);

            if ($event->remember) {
                Cookie::queue(Cookie::forever($name, $id));
            }
        }

        $guard->getSession()->put($name, $id);
    }

    public static function end(string $guard): void
    {
        $request = self::guard($guard)->getRequest();
        $ended = [self::guard($guard)->getSession()->remove(self::name($guard)), $request->cookies->get(self::name($guard))];

        foreach (array_unique(array_filter($ended, is_string(...))) as $id) {
            self::recordEnd($id);
        }

        if ($request->cookies->has(self::name($guard))) {
            $request->cookies->remove(self::name($guard));
            Cookie::queue(Cookie::forget(self::name($guard)));
        }
    }

    /**
     * Staff leave with all that the session holds, the sign-in of a customer included.
     */
    public static function endAll(): void
    {
        foreach (self::GUARDS as $guard) {
            self::end($guard);
        }
    }

    /**
     * Takes out of the request the sign-ins that ended. For both guards, even if the request only needs one: the session
     * is stored again after each request, and would otherwise outlive the record of the end of the other.
     */
    public static function dropEnded(Request $request): void
    {
        $session = $request->session();

        foreach (self::GUARDS as $guard) {
            if (self::hasEnded($session->get(self::name($guard)))) {
                $session->forget([self::guard($guard)->getName(), "password_hash_{$guard}", self::name($guard)]);
            }

            if (self::hasEnded($request->cookies->get(self::name($guard)))) {
                $request->cookies->remove(self::guard($guard)->getRecallerName());
                $request->cookies->remove(self::name($guard));
            }
        }
    }

    /** In the session, and in the cookie that goes with the one of « remember me ». */
    private static function name(string $guard): string
    {
        return "sign_in_{$guard}";
    }

    private static function hasEnded(mixed $id): bool
    {
        return is_string($id) && Cache::has(self::endKey($id));
    }

    /**
     * For as long as a copy of the session may live, plus a day for the request that stores the last one.
     */
    private static function recordEnd(string $id): void
    {
        Cache::put(self::endKey($id), true, now()->addMinutes(config()->integer('session.lifetime'))->addDay());
    }

    private static function endKey(string $id): string
    {
        return "ended-sign-in:{$id}";
    }

    private static function guard(string $name): SessionGuard
    {
        $guard = Auth::guard($name);
        assert($guard instanceof SessionGuard);

        return $guard;
    }
}
