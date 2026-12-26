<?php

namespace App\Support\Bookings;

use App\Models\Booking;
use App\Models\Customer;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\ValidationException;

/**
 * Limits the confirmation emails that a guest asks for after the first one, so that the page cannot flood
 * a mailbox, whoever it belongs to.
 */
final class BookingEmailLimit
{
    private const int WAIT_SECONDS = 60;

    private const int MAX_PER_BOOKING = 5;

    private const int MAX_PER_ADDRESS = 5;

    private const int HOUR = 3600;

    /**
     * Counts one more email of this booking to its address, or refuses it. A refusal counts nothing.
     *
     * @throws ValidationException
     */
    public static function hit(Booking $booking): void
    {
        $email = Customer::normalizeEmail((string) $booking->contact_email);
        $perBooking = 'booking-email|booking|'.$booking->getKey();
        $perAddress = 'booking-email|address|'.$email;
        $wait = $perBooking.'|'.$email;

        if (RateLimiter::tooManyAttempts($wait, 1)) {
            self::refuse('booking', __('An email was just sent. Wait another :seconds seconds before you ask for one again.', [
                'seconds' => max(1, RateLimiter::availableIn($wait)),
            ]));
        }

        if (RateLimiter::tooManyAttempts($perBooking, self::MAX_PER_BOOKING)) {
            self::refuse('booking', __('This booking has reached its maximum number of emails. Look for them in your junk mail.'));
        }

        if (RateLimiter::tooManyAttempts($perAddress, self::MAX_PER_ADDRESS)) {
            self::refuse('contact_email', __('This address already received several emails. Look in the junk mail, or enter another address.'));
        }

        RateLimiter::hit($wait, self::WAIT_SECONDS);
        RateLimiter::hit($perBooking, self::HOUR);
        RateLimiter::hit($perAddress, self::HOUR);
    }

    /**
     * @throws ValidationException
     */
    private static function refuse(string $key, string $message): never
    {
        throw ValidationException::withMessages([$key => [$message]]);
    }
}
