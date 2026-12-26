<?php

namespace App\Support;

use App\Models\Program;
use Carbon\CarbonImmutable;
use Carbon\CarbonInterface;

/**
 * Guests must be at the dock 5 minutes before departure; staff may give their seat away after that.
 */
final class ArrivalDeadline
{
    public const int MINUTES_BEFORE_DEPARTURE = 5;

    public static function forDeparture(CarbonInterface $departure): CarbonImmutable
    {
        return $departure->toImmutable()->subMinutes(self::MINUTES_BEFORE_DEPARTURE);
    }

    /**
     * The arrival instruction in the current application locale, as Markdown for emails.
     */
    public static function mailLine(CarbonInterface $departure, string $locale, ?Program $program): string
    {
        $instruction = __('Soyez au quai au plus tard 5 minutes avant le départ. Après, votre place pourra être cédée.');
        $arrival = self::forDeparture($departure);
        $deadline = __('Pour votre sortie : au plus tard le :day à :time.', [
            'day' => ProgramTimezone::formatWeekdayAndDay($arrival, $locale, $program),
            'time' => ProgramTimezone::formatTime($arrival, $locale, $program),
        ]);

        return "**{$instruction}** {$deadline}";
    }
}
