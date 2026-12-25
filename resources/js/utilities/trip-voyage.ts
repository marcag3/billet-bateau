import { ulid } from 'ulid';
import { programTodayYmd, toIsoOrNull, toTimezoneDateYmd } from './program-timezone-datetime';

type TripVoyage = { id: string; status?: string | null };

/** Same order as `VoyageStatus::precedence()` on the server. */
const STATUS_PRECEDENCE = ['underway', 'completed', 'cancelled', 'ready', 'draft'];

function precedence(voyage: TripVoyage): number {
    const index = STATUS_PRECEDENCE.indexOf(String(voyage.status ?? '').trim());
    return index === -1 ? STATUS_PRECEDENCE.length : index;
}

/**
 * The departure of a trip, given all of its departures. A trip has one, but some created offline before
 * departures shared the id of their trip have more.
 */
export function currentTripVoyage<T extends TripVoyage>(voyages: readonly T[]): T | null {
    const [first] = [...voyages].sort(
        (a, b) => precedence(a) - precedence(b) || (a.id < b.id ? -1 : 1),
    );
    return first ?? null;
}

/** The departure of each trip, by the id of the trip. */
export function currentVoyageByTripId<T extends TripVoyage & { trip_id: string | null }>(
    voyages: readonly T[],
): Map<string, T> {
    const voyagesByTripId = new Map<string, T[]>();
    for (const voyage of voyages) {
        if (voyage.trip_id != null) {
            voyagesByTripId.set(voyage.trip_id, [...(voyagesByTripId.get(voyage.trip_id) ?? []), voyage]);
        }
    }

    return new Map(
        [...voyagesByTripId].map(([tripId, tripVoyages]) => [tripId, currentTripVoyage(tripVoyages)!]),
    );
}

/** The departure of a trip, among those of the whole program. */
export function findTripVoyage<T extends TripVoyage & { trip_id: string | null }>(
    voyages: readonly T[],
    tripId: string,
): T | null {
    return currentTripVoyage(voyages.filter((voyage) => voyage.trip_id === tripId));
}

/**
 * Same rule as the server. A cancelled departure keeps its trip closed to bookings: staff restore the trip
 * instead. Once its trip is deleted, it has nothing left to restore.
 */
export function canDeleteVoyage(voyage: { status?: string | null; trip_id: string | null }): boolean {
    const status = String(voyage.status ?? '').trim();
    if (status === 'cancelled') {
        return voyage.trip_id == null;
    }
    return status !== 'underway' && status !== 'completed';
}

/** Same rule as `Trip::isRestorable()` on the server: until the end of the day of the trip, for the program. */
export function canRestoreTrip(
    trip: { scheduled_departure_at: Date | string | null },
    timezone: string,
    nowMs: number,
): boolean {
    const day = toTimezoneDateYmd(toIsoOrNull(trip.scheduled_departure_at) ?? '', timezone);
    return day === null || programTodayYmd(timezone, nowMs) <= day;
}

/**
 * A departure shares the id of its trip: two offline devices that each create it then upload the same
 * row. The id is only taken when staff moved that departure to another trip.
 */
export function newTripVoyageId(voyages: readonly TripVoyage[], tripId: string): string {
    return voyages.some((voyage) => voyage.id === tripId) ? ulid() : tripId;
}
