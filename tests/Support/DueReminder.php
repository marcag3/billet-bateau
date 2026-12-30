<?php

namespace Tests\Support;

use App\Enums\DepartureReminder;
use App\Models\Booking;
use App\Notifications\BookingDepartureReminderNotification;
use Illuminate\Support\Carbon;

/**
 * For the tests of what a reminder says: outside its time, it does not leave.
 */
final class DueReminder
{
    /**
     * Moves the clock to a time when the reminder is due.
     */
    public static function of(Booking $booking): BookingDepartureReminderNotification
    {
        Carbon::setTestNow($booking->trip->scheduled_departure_at->subHours(40));

        return new BookingDepartureReminderNotification($booking, DepartureReminder::Early);
    }
}
