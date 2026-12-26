import { computed, type Ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { seatsTakenByTripId } from '../powersync/control-panel-queries';
import type { TripWithRelationsRow } from '../powersync/joined-queries';
import { tripHasCapacityForBookingMove } from '../utilities/booking-admin-validation';
import { seatsFreeLabel } from '../utilities/seat-labels';
import { formatTripSelectLabel } from '../utilities/trip-select-label';
import { useCurrentTime } from './useCurrentTime';
import { useTripCardRows } from './useTripCardRows';

/** Seats left on the trips of a program, counted like the server does before it accepts a ticket. */
export function useTripSeats(programId: Readonly<Ref<string>>) {
    const { t, locale } = useI18n();
    const nowMs = useCurrentTime();
    const { rows: tripCardRows, isReady, loadRows } = useTripCardRows(programId);
    const seatsByTripId = computed(() => seatsTakenByTripId(tripCardRows.value, nowMs.value));

    function hasSeatForTicket(trip: { id: string; capacity: number | null }, seats: Map<string, number>): boolean {
        return tripHasCapacityForBookingMove({
            tripCapacity: trip.capacity,
            activeBookedTicketCount: seats.get(String(trip.id)) ?? 0,
            bookingTicketCount: 1,
        });
    }

    /** Whether one more ticket is too many. False for an unknown trip. */
    function isTripFull(tripId: string): boolean {
        const trip = tripCardRows.value.find(({ id }) => String(id) === tripId);
        return trip !== undefined && !hasSeatForTicket(trip, seatsByTripId.value);
    }

    /** Before a ticket is written. Another device may have sold the last seat since the page showed it. */
    async function assertSeatForTicket(tripId: string): Promise<void> {
        const trip = (await loadRows()).find(({ id }) => String(id) === tripId);
        if (trip !== undefined && !hasSeatForTicket(trip, seatsTakenByTripId([trip], Date.now()))) {
            throw new Error(t('programsControl.capacityFull'));
        }
    }

    /** « 24 déc. 2026 11 h 00 · Rabaska · 3 places libres », without the seats while they load. */
    function tripSelectLabel(trip: TripWithRelationsRow, timezone: string): string {
        const seats = isReady.value ? seatsFreeLabel(seatsByTripId.value.get(String(trip.id)) ?? 0, trip.capacity, t) : '';
        return [formatTripSelectLabel(trip, timezone, String(locale.value)), seats].filter((part) => part !== '').join(' · ');
    }

    return { nowMs, tripCardRows, isReady, seatsByTripId, isTripFull, assertSeatForTicket, tripSelectLabel };
}
