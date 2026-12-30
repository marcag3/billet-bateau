<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Support\Auth\SafeRedirectPath;
use App\Support\Auth\StaffSession;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;
use Laravel\Socialite\AbstractUser;
use Laravel\Socialite\Facades\Socialite;
use Laravel\Socialite\Two\InvalidStateException;
use Symfony\Component\HttpFoundation\RedirectResponse as SymfonyRedirectResponse;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Throwable;

class GoogleOAuthController extends Controller
{
    public function redirect(Request $request): SymfonyRedirectResponse
    {
        $this->ensureGoogleOAuthConfigured();

        // Without a page too: the one of an earlier try, perhaps by someone else, must not open.
        $request->session()->put(
            'oauth.intended_url',
            SafeRedirectPath::sanitize($request->string('redirect')->toString()),
        );

        return Socialite::driver('google')->redirect();
    }

    public function callback(Request $request): RedirectResponse
    {
        $this->ensureGoogleOAuthConfigured();

        if ($request->query('error') === 'access_denied') {
            return $this->loginErrorRedirect($request, 'google_denied');
        }

        try {
            $googleUser = Socialite::driver('google')->user();
        } catch (InvalidStateException) {
            return $this->loginErrorRedirect($request, 'google_failed');
        } catch (Throwable) {
            return $this->loginErrorRedirect($request, 'google_failed');
        }

        if (! $googleUser instanceof AbstractUser) {
            return $this->loginErrorRedirect($request, 'google_failed');
        }

        $user = $this->resolveUser($googleUser);

        if ($user === null) {
            return $this->loginErrorRedirect($request, 'google_account_not_found');
        }

        if (! $this->mayOpen($user, $googleUser)) {
            return $this->loginErrorRedirect($request, 'google_account_not_linked');
        }

        $this->linkGoogleAccount($user, $googleUser);

        $intendedUrl = SafeRedirectPath::sanitize(
            $request->session()->pull('oauth.intended_url'),
        );

        StaffSession::endOnThisDevice($request);
        Auth::guard('web')->login($user, remember: true);
        $request->session()->regenerate();

        return redirect($intendedUrl);
    }

    private function ensureGoogleOAuthConfigured(): void
    {
        if (! filled(config('services.google.client_id'))) {
            throw new NotFoundHttpException;
        }
    }

    private function resolveUser(AbstractUser $googleUser): ?User
    {
        $googleId = (string) $googleUser->getId();

        if ($googleId !== '') {
            $userByGoogleId = User::query()->where('google_id', $googleId)->first();
            if ($userByGoogleId !== null) {
                return $userByGoogleId;
            }
        }

        $email = User::normalizeEmail($googleUser->getEmail());
        if ($email === '' || ! $this->googleEmailIsVerified($googleUser)) {
            return null;
        }

        return User::query()->where('email', $email)->first();
    }

    /**
     * An account found by its address alone may be someone else's: its holder must have proven the address,
     * and not use it with another Google account.
     */
    private function mayOpen(User $user, AbstractUser $googleUser): bool
    {
        if (filled($user->google_id)) {
            return $user->google_id === (string) $googleUser->getId();
        }

        return $user->email_verified_at !== null;
    }

    private function linkGoogleAccount(User $user, AbstractUser $googleUser): void
    {
        $googleId = (string) $googleUser->getId();
        $updates = [];

        if (($user->google_id === null || $user->google_id === '') && $googleId !== '') {
            $updates['google_id'] = $googleId;
        }

        if ($user->email_verified_at === null
            && $user->email === User::normalizeEmail($googleUser->getEmail())
            && $this->googleEmailIsVerified($googleUser)) {
            $updates['email_verified_at'] = now();
        }

        if ($updates !== []) {
            $user->forceFill($updates)->save();
        }
    }

    /**
     * Matching an account by email is only safe when Google vouches for the address.
     */
    private function googleEmailIsVerified(AbstractUser $googleUser): bool
    {
        return ($googleUser->getRaw()['email_verified'] ?? false) === true;
    }

    /**
     * Gives the page that was asked for back to the sign-in page, which names it without the `/app` of its router.
     */
    private function loginErrorRedirect(Request $request, string $error): RedirectResponse
    {
        $page = Str::chopStart(SafeRedirectPath::sanitize($request->session()->pull('oauth.intended_url')), '/app');

        return redirect('/app/login?'.http_build_query(['error' => $error, 'redirect' => $page === '' ? null : $page]));
    }
}
