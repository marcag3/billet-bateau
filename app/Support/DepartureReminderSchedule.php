<?php

namespace App\Support;

use App\Enums\DepartureReminder;
use App\Models\Booking;
use Carbon\CarbonImmutable;
use Carbon\CarbonInterface;

/**
 * Decides which reminder a booking should get now.
 *
 * A reminder stays due until the next one takes over, or until the arrival deadline for the last one,
 * so a run of the scheduler that was missed is caught up without sending two reminders together.
 */
final class DepartureReminderSchedule
{
    public const int EARLY_HOURS_BEFORE_DEPARTURE = 48;

    private const int MORNING_HOUR = 7;

    /** Departures too early for the usual morning hour are reminded this long before instead. */
    private const int MORNING_MIN_HOURS_BEFORE_DEPARTURE = 2;

    public static function dueReminder(Booking $booking, CarbonInterface $now): ?DepartureReminder
    {
        $scheduledDepartureAt = $booking->trip?->scheduled_departure_at;

        if ($scheduledDepartureAt === null || $now->gte(ArrivalDeadline::forDeparture($scheduledDepartureAt))) {
            return null;
        }

        $timezone = ProgramTimezone::resolve($booking->program);
        $departure = $scheduledDepartureAt->toImmutable()->setTimezone($timezone);
        $morningDueAt = self::morningDueAt($departure);
        $earlyDueAt = $departure->subHours(self::EARLY_HOURS_BEFORE_DEPARTURE);

        [$reminder, $dueAt] = $now->gte($morningDueAt)
            ? [DepartureReminder::Morning, $morningDueAt]
            : [DepartureReminder::Early, $earlyDueAt];

        if ($now->lt($dueAt) || $booking->getAttribute($reminder->value) !== null) {
            return null;
        }

        // The guest heard of this departure on the day of the reminder or later: nothing to recall. By email, or
        // from the staff who booked for them, like a walk-in on the day of the trip.
        $informedAt = $booking->departure_informed_at ?? $booking->created_at;
        if ($informedAt !== null
            && $informedAt->toImmutable()->setTimezone($timezone)->toDateString() >= $dueAt->toDateString()) {
            return null;
        }

        return $reminder;
    }

    private static function morningDueAt(CarbonImmutable $departure): CarbonImmutable
    {
        return $departure->setTime(self::MORNING_HOUR, 0)
            ->min($departure->subHours(self::MORNING_MIN_HOURS_BEFORE_DEPARTURE))
            ->max($departure->startOfDay());
    }
}
