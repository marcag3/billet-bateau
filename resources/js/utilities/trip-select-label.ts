import type { TripWithRelationsRow } from '../powersync/joined-queries';
import { formatDepartureParts } from './program-timezone-datetime';

/** « 24 déc. 2026 11 h 00 · Rabaska » */
export function formatTripSelectLabel(
    trip: Pick<TripWithRelationsRow, 'scheduled_departure_at' | 'product_name'>,
    timezone: string,
    locale: string,
): string {
    const product = String(trip.product_name ?? '—');
    const dep = trip.scheduled_departure_at;
    if (dep == null || String(dep).trim() === '') {
        return `— · ${product}`;
    }

    const { date, time } = formatDepartureParts(String(dep), timezone, locale);

    return `${date} ${time} · ${product}`;
}
