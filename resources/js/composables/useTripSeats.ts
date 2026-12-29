import { computed, type Ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { seatsByTripId } from '../powersync/control-panel-queries';
import type { TripWithRelationsRow } from '../powersync/joined-queries';
import { seatsFreeLabel } from '../utilities/seat-labels';
import { formatTripSelectLabel } from '../utilities/trip-select-label';
import { hasSeatsForTickets } from '../utilities/trip-seats';
import { inSeatTurn } from '../utilities/turn-queue';
import { UserFacingError } from '../utilities/user-facing-error';
import { useCurrentTime } from './useCurrentTime';
import { useTripCardLoader, useTripCardRows } from './useTripCardRows';

/**
 * Seats left on trips, counted like the server does before it accepts a ticket.
 *
 * @param trips Those that the page offers, null while they load. The bookings of the others stay unread.
 */
export function useTripSeats(
    programId: Readonly<Ref<string>>,
    trips: Readonly<Ref<readonly { id: string }[] | null>>,
) {
    const { t, locale } = useI18n();
    const nowMs = useCurrentTime();
    const { cardReader, loadCard } = useTripCardLoader(programId);
    /** A trip that leaves the list stays read: the bookings of all the others would be read again without it. */
    const scope = computed((previous?: { tripIds: string[] } | null) => {
        const tripIds = trips.value && trips.value.map(({ id }) => id);
        const isRead = previous && tripIds?.every((id) => previous.tripIds.includes(id));
        return isRead ? previous : tripIds && { tripIds };
    });
    const tripCardRows = useTripCardRows(programId, scope);
    const tripSeats = computed(() => tripCardRows.value && seatsByTripId(tripCardRows.value, nowMs.value));

    /**
     * Whether this many new tickets have a seat on the trip. True for an unknown trip, and while
     * the seats load: `takeSeats()` counts them before the write.
     */
    function hasSeats(tripId: string, count: number): boolean {
        const seats = tripSeats.value?.get(tripId);
        return seats === undefined || hasSeatsForTickets(seats, count);
    }

    /**
     * Why this many tickets cannot go on a trip: the key of the text that tells staff. Null when they can, and until
     * staff choose one.
     *
     * @param trips Those that take bookings, null while they load.
     */
    function tripBlock(trips: readonly { id: string }[] | null, tripId: string, count: number): string | null {
        if (tripId === '') {
            return null;
        }
        // It left, was cancelled or was deleted meanwhile.
        if (trips !== null && !trips.some(({ id }) => id === tripId)) {
            return 'programsControlAdmin.tripUnavailable';
        }
        return count === 0 || hasSeats(tripId, count) ? null : 'programsControl.capacityFull';
    }

    /**
     * Writes what takes seats, if the rows of now still have them: another device may have sold them meanwhile. The
     * boardings of this device wait for their turn, so none comes between the count and the write.
     *
     * @param request Read once the turn has come: the boarding before may have changed the answer. It throws what
     * staff read when the write is no longer possible. A count of 0 always fits.
     */
    function takeSeats<T>(request: () => { tripId: string; count: number }, write: () => Promise<T>): Promise<T> {
        return inSeatTurn(async () => {
            const readCard = await cardReader();
            const { tripId, count } = request();
            const card = readCard(tripId);
            if (count > 0 && card !== null && !hasSeatsForTickets(card.seats, count)) {
                throw new UserFacingError(t('programsControl.capacityFull'));
            }
            return write();
        });
    }

    /** « 24 déc. 2026 11 h 00 · Rabaska · 3 places libres », without the seats while they load. */
    function tripSelectLabel(trip: TripWithRelationsRow, timezone: string): string {
        const seats = tripSeats.value?.get(String(trip.id));
        const seatsLabel = seats === undefined ? '' : seatsFreeLabel(seats.held, seats.capacity, t);
        return [formatTripSelectLabel(trip, timezone, String(locale.value)), seatsLabel].filter((part) => part !== '').join(' · ');
    }

    return { nowMs, tripCardRows, loadCard, hasSeats, tripBlock, takeSeats, tripSelectLabel };
}
