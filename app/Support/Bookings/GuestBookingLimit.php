<?php

namespace App\Support\Bookings;

use App\Models\Booking;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * How many upcoming bookings one email address may have.
 */
final class GuestBookingLimit
{
    /**
     * Must run inside a transaction, before the lock of any trip: the lock keeps two simultaneous bookings
     * of the same guest, on two different trips, from both passing the check.
     *
     * @param  string  $email  Normalized.
     *
     * @throws ValidationException
     */
    public static function assertNotReached(string $email, ?string $locale = null): void
    {
        DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', ['booking-email|'.$email]);

        $maxActive = (int) config('bookings.max_active_per_customer');

        if (Booking::query()->activeForEmail($email)->count() >= $maxActive) {
            throw ValidationException::withMessages([
                'contact_email' => [__(
                    'This email address already has :max upcoming bookings, the maximum. Cancel one to book again.',
                    ['max' => $maxActive],
                    $locale,
                )],
            ]);
        }
    }
}
