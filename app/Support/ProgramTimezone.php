<?php

namespace App\Support;

use App\Models\Program;
use Carbon\CarbonImmutable;
use Carbon\CarbonInterface;

final class ProgramTimezone
{
    public const string DEFAULT = 'America/Toronto';

    public static function resolve(?Program $program): string
    {
        $timezone = '';
        if ($program !== null) {
            $raw = $program->getAttributes()['timezone'] ?? null;
            if ($raw !== null) {
                $timezone = trim((string) $raw);
            }
        }

        if ($timezone !== '' && in_array($timezone, timezone_identifiers_list(), true)) {
            return $timezone;
        }

        return self::DEFAULT;
    }

    /** The current day of the program, to compare with its days without a time, like `end_date`. */
    public static function today(?Program $program): string
    {
        return now(self::resolve($program))->toDateString();
    }

    /** A trip that leaves before it belongs to a day that is over. */
    public static function startOfToday(?Program $program): CarbonImmutable
    {
        return CarbonImmutable::today(self::resolve($program))->utc();
    }

    public static function formatDeparture(
        ?CarbonInterface $departure,
        string $locale,
        ?Program $program,
    ): string {
        if ($departure === null) {
            return '—';
        }

        return $departure
            ->timezone(self::resolve($program))
            ->locale($locale)
            ->isoFormat(
                $locale === 'fr'
                    ? 'dddd D MMMM YYYY [à] HH:mm'
                    : 'dddd, MMMM D, YYYY [at] h:mm A',
            );
    }

    /**
     * « 24 décembre », with the year only when it is not the current one.
     */
    public static function formatDay(CarbonInterface $instant, string $locale, ?Program $program): string
    {
        $timezone = self::resolve($program);
        $day = $instant->toImmutable()->setTimezone($timezone)->locale($locale);
        $format = $locale === 'fr' ? 'Do MMMM' : 'MMMM D';

        if ($day->year !== now($timezone)->year) {
            $format .= $locale === 'fr' ? ' YYYY' : ', YYYY';
        }

        return $day->isoFormat($format);
    }

    /**
     * « jeudi 24 décembre »
     */
    public static function formatWeekdayAndDay(CarbonInterface $instant, string $locale, ?Program $program): string
    {
        return $instant
            ->toImmutable()
            ->setTimezone(self::resolve($program))
            ->locale($locale)
            ->isoFormat($locale === 'fr' ? 'dddd Do MMMM' : 'dddd, MMMM D');
    }

    public static function formatTime(CarbonInterface $instant, string $locale, ?Program $program): string
    {
        return $instant
            ->toImmutable()
            ->setTimezone(self::resolve($program))
            ->locale($locale)
            ->isoFormat($locale === 'fr' ? 'H [h] mm' : 'h:mm A');
    }

    public static function formatDateTime(
        ?CarbonInterface $instant,
        string $locale,
        ?Program $program,
    ): string {
        if ($instant === null) {
            return '—';
        }

        return $instant
            ->timezone(self::resolve($program))
            ->locale($locale)
            ->isoFormat(
                $locale === 'fr'
                    ? 'dddd D MMMM YYYY [à] HH:mm'
                    : 'dddd, MMMM D, YYYY [at] h:mm A',
            );
    }
}
