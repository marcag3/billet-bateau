import { formatIsoInTimezone } from './program-timezone-datetime';

/** Guests must be at the dock this long before departure; their seat may be given away after that. */
export const ARRIVAL_DEADLINE_MINUTES = 5;

/** Local time guests must be at the dock by, e.g. « 13 h 55 » in French. Empty without a valid departure. */
export function formatArrivalDeadline(departureIso: string, timezone: string, locale: string): string {
    const departureMs = new Date(departureIso).getTime();
    if (Number.isNaN(departureMs)) {
        return '';
    }

    return formatIsoInTimezone(
        new Date(departureMs - ARRIVAL_DEADLINE_MINUTES * 60_000).toISOString(),
        timezone,
        locale === 'fr' ? 'fr-CA' : locale,
        { timeStyle: 'short' },
    );
}
