<?php

use App\Http\Controllers\Api\CustomerBookingController;
use App\Http\Controllers\Api\CustomerLinkController;
use App\Http\Controllers\Api\CustomerPrefillController;
use App\Http\Controllers\Api\CustomerSessionController;
use App\Http\Controllers\Api\PowerSyncCredentialsController;
use App\Http\Controllers\Api\PowerSyncUploadController;
use App\Http\Controllers\Api\PresignUploadController;
use App\Http\Controllers\Api\ProgramController;
use App\Http\Controllers\Api\ProgramInvitationController;
use App\Http\Controllers\Api\ProgramMembershipController;
use App\Http\Controllers\Api\PublicBookingAttendanceController;
use App\Http\Controllers\Api\PublicBookingCancelController;
use App\Http\Controllers\Api\PublicBookingController;
use App\Http\Controllers\Api\PublicBookingHoldController;
use App\Http\Controllers\Api\PublicProgramController;
use App\Http\Controllers\Auth\EmailChangeController;
use App\Http\Controllers\Auth\ProfileController;
use App\Http\Controllers\Auth\SessionController;
use App\Http\Middleware\EnsureLocalDataOwner;
use Illuminate\Support\Facades\Route;

// Each limit names its counter, its third argument: without one, all of them count together.
// Guests count by Internet address, which a group shares on the same Wi-Fi. In one minute, 30 of them must be able to
// book (8 public requests each) and to sign in (2 for the session, 2 for the link).
Route::prefix('public')->middleware('throttle:240,1,public')->group(function (): void {
    Route::get('programs', [PublicProgramController::class, 'index'])->name('api.public.programs.index');
    Route::get('programs/{program:slug}', [PublicProgramController::class, 'show'])
        ->where('program', '[^/]+')
        ->name('api.public.programs.show');
    Route::get('programs/{program:slug}/booking-options', [PublicBookingController::class, 'bookingOptions'])
        ->where('program', '[^/]+')
        ->name('api.public.programs.booking-options');
    Route::post('programs/{program:slug}/bookings', [PublicBookingController::class, 'store'])
        ->middleware('throttle:public-booking')
        ->where('program', '[^/]+')
        ->name('api.public.programs.bookings.store');
    Route::post('bookings/hold', [PublicBookingHoldController::class, 'show'])
        ->name('api.public.bookings.hold.show');
    Route::post('bookings/hold/resend', [PublicBookingHoldController::class, 'resend'])
        ->middleware('throttle:booking-email')
        ->name('api.public.bookings.hold.resend');
    Route::post('bookings/hold/email', [PublicBookingHoldController::class, 'correctEmail'])
        ->middleware('throttle:booking-email')
        ->name('api.public.bookings.hold.email');
    Route::get('bookings/cancel/{token}', [PublicBookingCancelController::class, 'show'])
        ->where('token', '[A-Za-z0-9]{64}')
        ->name('api.public.bookings.cancel.show');
    Route::post('bookings/cancel/{token}', [PublicBookingCancelController::class, 'cancel'])
        ->where('token', '[A-Za-z0-9]{64}')
        ->name('api.public.bookings.cancel.destroy');
    Route::get('bookings/confirm/{token}', [PublicBookingAttendanceController::class, 'show'])
        ->where('token', '[A-Za-z0-9]{64}')
        ->name('api.public.bookings.confirm.show');
    Route::post('bookings/confirm/{token}', [PublicBookingAttendanceController::class, 'confirm'])
        ->where('token', '[A-Za-z0-9]{64}')
        ->name('api.public.bookings.confirm.store');
});

Route::prefix('customer')->middleware('web')->group(function (): void {
    Route::get('session', [CustomerSessionController::class, 'show'])
        ->middleware('throttle:60,1,customer-session')
        ->name('api.customer.session.show');
    Route::delete('session', [CustomerSessionController::class, 'destroy'])
        ->middleware('throttle:60,1,customer-session')
        ->name('api.customer.session.destroy');
    Route::post('link', [CustomerLinkController::class, 'send'])
        ->middleware('throttle:customer-link-request')
        ->name('api.customer.link.send');
    Route::post('link/preview', [CustomerLinkController::class, 'preview'])
        ->middleware('throttle:60,1,customer-link')
        ->name('api.customer.link.preview');
    Route::post('link/use', [CustomerLinkController::class, 'use'])
        ->middleware('throttle:60,1,customer-link')
        ->name('api.customer.link.use');
    Route::get('programs/{program:slug}/prefill', [CustomerPrefillController::class, 'show'])
        ->middleware('throttle:60,1,customer-prefill')
        ->where('program', '[^/]+')
        ->name('api.customer.programs.prefill');

    Route::prefix('bookings')->middleware('throttle:120,1,customer-bookings')->group(function (): void {
        Route::get('/', [CustomerBookingController::class, 'index'])->name('api.customer.bookings.index');
        Route::get('{bookingId}/trips', [CustomerBookingController::class, 'trips'])
            ->whereUlid('bookingId')
            ->name('api.customer.bookings.trips');
        Route::patch('{bookingId}/trip', [CustomerBookingController::class, 'changeTrip'])
            ->whereUlid('bookingId')
            ->name('api.customer.bookings.change-trip');
        Route::patch('{bookingId}/tickets', [CustomerBookingController::class, 'reduce'])
            ->whereUlid('bookingId')
            ->name('api.customer.bookings.reduce');
        Route::post('{bookingId}/confirm', [CustomerBookingController::class, 'confirm'])
            ->whereUlid('bookingId')
            ->name('api.customer.bookings.confirm');
        Route::delete('{bookingId}', [CustomerBookingController::class, 'cancel'])
            ->whereUlid('bookingId')
            ->name('api.customer.bookings.cancel');
    });
});

Route::middleware(['web', 'throttle:60,1,session'])->group(function (): void {
    Route::get('/auth/me', [SessionController::class, 'me'])->name('api.auth.me');
});

Route::middleware(['web', 'auth:sanctum', EnsureLocalDataOwner::class])->group(function (): void {
    Route::prefix('powersync')->group(function (): void {
        Route::get('/credentials', PowerSyncCredentialsController::class)
            ->middleware('throttle:60,1,powersync-credentials')
            ->name('api.powersync.credentials');
        Route::post('/upload', PowerSyncUploadController::class)
            ->middleware('throttle:60,1,powersync-upload')
            ->name('api.powersync.upload');
    });
    Route::post('/presign-upload', [PresignUploadController::class, 'presignUpload'])
        ->middleware('throttle:20,1,photo-upload')
        ->name('api.presign-upload');
});

Route::middleware(['web', 'auth:sanctum', EnsureLocalDataOwner::class, 'throttle:60,1,staff'])->group(function (): void {
    Route::put('/auth/profile', [ProfileController::class, 'update'])->name('api.auth.profile.update');
    Route::post('/auth/email/confirm', [EmailChangeController::class, 'confirm'])->name('api.auth.email.confirm');
    Route::put('/auth/password', [ProfileController::class, 'updatePassword'])->name('api.auth.password.update');
    Route::post('/programs', [ProgramController::class, 'store'])->name('api.programs.store');
    Route::post('/programs/{programId}/invitations', [ProgramInvitationController::class, 'store'])
        ->whereUlid('programId')
        ->name('api.programs.invitations.store');
    Route::get('/programs/{programId}/membership', [ProgramMembershipController::class, 'index'])
        ->whereUlid('programId')
        ->name('api.programs.membership.index');
    Route::delete('/programs/{programId}/members/{userId}', [ProgramMembershipController::class, 'destroyMember'])
        ->whereUlid('programId')
        ->whereUlid('userId')
        ->name('api.programs.members.destroy');
    Route::delete('/programs/{programId}/invitations/{invitationId}', [ProgramMembershipController::class, 'destroyInvitation'])
        ->whereUlid('programId')
        ->whereUlid('invitationId')
        ->name('api.programs.invitations.destroy');
    Route::post('/programs/{programId}/transfer-ownership', [ProgramMembershipController::class, 'transferOwnership'])
        ->whereUlid('programId')
        ->name('api.programs.transfer-ownership');
});
