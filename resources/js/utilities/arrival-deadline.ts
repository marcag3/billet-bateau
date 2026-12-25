import { formatIsoInTimezone, toIntlLocale } from './program-timezone-datetime';

/** Guests must be at the dock this long before departure; their seat may be given away after that. */
export const ARRIVAL_DEADLINE_MINUTES = 5;

/**
 * Local day and time guests must be at the dock by, e.g. « jeudi 24 décembre » and « 13 h 55 » in French.
 * Just after midnight, the day is the one before the departure. Null without a valid departure.
 */
export function arrivalDeadline(
    departureIso: string,
    timezone: string,
    locale: string,
): { day: string; time: string } | null {
    const departureMs = new Date(departureIso).getTime();
    if (Number.isNaN(departureMs)) {
        return null;
    }
    const deadline = new Date(departureMs - ARRIVAL_DEADLINE_MINUTES * 60_000).toISOString();

    return {
        day: formatIsoInTimezone(deadline, timezone, toIntlLocale(locale), {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
        }),
        time: formatIsoInTimezone(deadline, timezone, toIntlLocale(locale), { timeStyle: 'short' }),
    };
}
