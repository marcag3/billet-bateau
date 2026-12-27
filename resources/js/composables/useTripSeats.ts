import { computed, type Ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { seatsByTripId } from '../powersync/control-panel-queries';
import type { TripWithRelationsRow } from '../powersync/joined-queries';
import { seatsFreeLabel } from '../utilities/seat-labels';
import { formatTripSelectLabel } from '../utilities/trip-select-label';
import { hasSeatsForTickets } from '../utilities/trip-seats';
import { UserFacingError } from '../utilities/user-facing-error';
import { useCurrentTime } from './useCurrentTime';
import { useTripCardRows } from './useTripCardRows';

/** Seats left on the trips of a program, counted like the server does before it accepts a ticket. */
export function useTripSeats(programId: Readonly<Ref<string>>) {
    const { t, locale } = useI18n();
    const nowMs = useCurrentTime();
    const { rows: tripCardRows, isReady, loadRows, loadCard } = useTripCardRows(programId);
    const tripSeats = computed(() => seatsByTripId(tripCardRows.value, nowMs.value));

    /** Whether this many new tickets have a seat on the trip. True for an unknown trip. */
    function hasSeats(tripId: string, count: number): boolean {
        const seats = tripSeats.value.get(tripId);
        return seats === undefined || hasSeatsForTickets(seats, count);
    }

    /** The same from the rows of now, to ask before a write: another device may have sold the seats meanwhile. */
    async function hasSeatsNow(tripId: string, count: number): Promise<boolean> {
        const row = (await loadRows()).find(({ id }) => String(id) === tripId);
        const seats = row && seatsByTripId([row], Date.now()).get(tripId);
        return seats === undefined || hasSeatsForTickets(seats, count);
    }

    /** Before tickets take their seats. */
    async function assertSeats(tripId: string, count: number): Promise<void> {
        if (!(await hasSeatsNow(tripId, count))) {
            throw new UserFacingError(t('programsControl.capacityFull'));
        }
    }

    /** « 24 déc. 2026 11 h 00 · Rabaska · 3 places libres », without the seats while they load. */
    function tripSelectLabel(trip: TripWithRelationsRow, timezone: string): string {
        const seats = isReady.value ? tripSeats.value.get(String(trip.id)) : undefined;
        const seatsLabel = seats === undefined ? '' : seatsFreeLabel(seats.held, seats.capacity, t);
        return [formatTripSelectLabel(trip, timezone, String(locale.value)), seatsLabel].filter((part) => part !== '').join(' · ');
    }

    return { nowMs, tripCardRows, isReady, loadCard, hasSeats, hasSeatsNow, assertSeats, tripSelectLabel };
}
