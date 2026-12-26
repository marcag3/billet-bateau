<?php

namespace App\Enums;

/**
 * Reminder emails sent before a departure; each value is the `bookings` column recording the send.
 */
enum DepartureReminder: string
{
    case Early = 'early_reminder_sent_at';
    case Morning = 'morning_reminder_sent_at';
}
