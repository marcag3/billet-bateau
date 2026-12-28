<?php

use App\Http\Controllers\AppServiceWorkerConfigController;
use App\Http\Controllers\Auth\GoogleOAuthController;
use App\Http\Controllers\Auth\InstallController;
use App\Http\Controllers\Auth\PasswordResetController;
use App\Http\Controllers\Auth\ProgramInvitationAcceptController;
use App\Http\Controllers\Auth\SessionController;
use App\Http\Controllers\PublicPageController;
use App\Http\Middleware\EnsureApplicationIsInstalled;
use Illuminate\Support\Facades\Route;

Route::middleware(['web', EnsureApplicationIsInstalled::class])->group(function (): void {
    Route::get('/app/sw-config.json', AppServiceWorkerConfigController::class)
        ->name('app.sw-config');

    Route::get('/app/invite/{token}', function () {
        return view('app');
    })->where('token', '[A-Za-z0-9]{64}')->name('app.invite');

    Route::get('/app/confirm-email/{token}', function () {
        return view('app');
    })->where('token', '[A-Za-z0-9]{64}')->name('app.confirm-email');

    Route::middleware('throttle:120,1,invitation')->group(function (): void {
        Route::get('/invite/{token}', [ProgramInvitationAcceptController::class, 'show'])
            ->where('token', '[A-Za-z0-9]{64}')
            ->name('invite.show');
        Route::post('/invite/{token}/accept', [ProgramInvitationAcceptController::class, 'accept'])
            ->where('token', '[A-Za-z0-9]{64}')
            ->name('invite.accept');
    });
});

// Not for guests only: the app may not know yet that a session is still open. `guest` would send it a page in place of
// JSON, and would open the app of the earlier person for whoever signs in with Google.
Route::get('/setup/status', [InstallController::class, 'status'])->name('setup.status');
Route::post('/setup', [InstallController::class, 'store'])
    ->name('setup.store');

Route::middleware(EnsureApplicationIsInstalled::class)->group(function (): void {
    Route::post('/login', [SessionController::class, 'store'])
        ->middleware('throttle:login')
        ->name('login');

    Route::middleware('throttle:6,1,password-reset')->group(function (): void {
        Route::post('/forgot-password', [PasswordResetController::class, 'sendLink'])->name('password.email');
        Route::post('/reset-password', [PasswordResetController::class, 'reset'])
            ->name('password.update');
    });

    Route::middleware('throttle:10,1,google-sign-in')->group(function (): void {
        Route::get('/auth/google/redirect', [GoogleOAuthController::class, 'redirect'])
            ->name('auth.google.redirect');
        Route::get('/auth/google/callback', [GoogleOAuthController::class, 'callback'])
            ->name('auth.google.callback');
    });
});

Route::middleware('guest')->group(function (): void {
    Route::get('/app/setup', function () {
        return view('app');
    })->name('app.setup');

    Route::middleware(EnsureApplicationIsInstalled::class)->group(function (): void {
        Route::get('/app/login', function () {
            return view('app');
        })->name('app.login');

        Route::get('/app/forgot-password', function () {
            return view('app');
        })->name('app.forgot-password');

        Route::get('/app/reset-password', function () {
            return view('app');
        })->name('app.reset-password');
    });
});

Route::middleware('auth:sanctum')->group(function (): void {
    Route::post('/logout', [SessionController::class, 'destroy'])->name('logout');
    Route::get('/app/{any?}', function () {
        return view('app');
    })->where('any', '.*');
});

Route::get('/programs/{identifier}', [PublicPageController::class, 'program'])->name('public.program');

Route::fallback([PublicPageController::class, 'show'])->name('public.spa');
