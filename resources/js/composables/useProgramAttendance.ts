import { computed, type Ref } from 'vue';
import { useLiveQuery } from './useLiveQuery';
import { eq } from '@tanstack/db';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { liveQueryRows } from '../powersync/live-query-casts';
import type { BookingOutput } from '../powersync/bookings.collection';
import type { VoyageOutput } from '../powersync/voyages.collection';
import {
    computeTripAttendance,
    sumAttendanceCounts,
    type AttendanceCounts,
} from '../utilities/booking-attendance';
import type { DateRange } from '../utilities/attendance-period-route';
import { resolveProgramTimezone, toTimezoneDateYmd } from '../utilities/program-timezone-datetime';
import { hasDeparted } from '../utilities/trip-voyage';
import { useProgram } from './useProgram';

type TripRow = { id: string; scheduled_departure_at: Date | string | null; productName: string | null };
type TicketRow = { id: string; booking_id: string | null };
type PassengerRow = {
    id: string;
    voyage_id: string | null;
    booking_id: string | null;
    booking_ticket_id: string | null;
};

export type TripAttendanceRow = AttendanceCounts & {
    id: string;
    departureAt: string;
    productName: string;
    hasDeparted: boolean;
};

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string | null): Map<string, T[]> {
    const groups = new Map<string, T[]>();
    for (const row of rows) {
        const key = String(keyOf(row) ?? '');
        const group = groups.get(key);
        if (group == null) {
            groups.set(key, [row]);
        } else {
            group.push(row);
        }
    }
    return groups;
}

/** Attendance per departure of the active program. */
export function useProgramAttendance(range: Readonly<Ref<DateRange>>) {
    const { collections, activeProgramIdRef } = getAppPowerSyncContext();

    const program = useProgram(activeProgramIdRef);

    const { data: tripsRaw, isReady: areTripsReady } = useLiveQuery(
        (qb) => {
            const trips = collections.trips.value;
            const products = collections.products.value;
            const pid = activeProgramIdRef.value.trim();
            if (!trips || !products || !pid) {
                return undefined;
            }
            return qb
                .from({ trip: trips })
                .leftJoin({ product: products }, ({ trip, product }) =>
                    eq(trip.product_id, product.id),
                )
                .where(({ trip }) => eq(trip.program_id, pid))
                .select(({ trip, product }) => ({
                    id: trip.id,
                    scheduled_departure_at: trip.scheduled_departure_at,
                    productName: product.name,
                }));
        },
        [collections.trips, collections.products, activeProgramIdRef],
    );

    const { data: voyagesRaw, isReady: areVoyagesReady } = useLiveQuery(
        (qb) => {
            const col = collections.voyages.value;
            const pid = activeProgramIdRef.value.trim();
            return col && pid
                ? qb.from({ v: col }).where(({ v }) => eq(v.program_id, pid))
                : undefined;
        },
        [collections.voyages, activeProgramIdRef],
    );

    const { data: bookingsRaw, isReady: areBookingsReady } = useLiveQuery(
        (qb) => {
            const col = collections.bookings.value;
            const pid = activeProgramIdRef.value.trim();
            return col && pid
                ? qb.from({ b: col }).where(({ b }) => eq(b.program_id, pid))
                : undefined;
        },
        [collections.bookings, activeProgramIdRef],
    );

    const { data: ticketsRaw, isReady: areTicketsReady } = useLiveQuery(
        (qb) => {
            const col = collections.booking_tickets.value;
            return col ? qb.from({ bt: col }) : undefined;
        },
        [collections.booking_tickets],
    );

    const { data: passengersRaw, isReady: arePassengersReady } = useLiveQuery(
        (qb) => {
            const col = collections.passengers.value;
            return col ? qb.from({ pa: col }) : undefined;
        },
        [collections.passengers],
    );

    /** One missing part makes the counts wrong, and the timezone of the program decides which departures count. */
    const isReady = computed(
        () =>
            program.value !== null &&
            areTripsReady.value &&
            areVoyagesReady.value &&
            areBookingsReady.value &&
            areTicketsReady.value &&
            arePassengersReady.value,
    );

    const programTimezone = computed(() => resolveProgramTimezone(program.value?.timezone));

    /** None until `isReady`. */
    const rows = computed((): TripAttendanceRow[] => {
        if (!isReady.value) {
            return [];
        }
        const { startYmd, endYmd } = range.value;
        const voyagesByTrip = groupBy(
            liveQueryRows<VoyageOutput>(voyagesRaw.value),
            (voyage) => voyage.trip_id,
        );
        const bookingsByTrip = groupBy(
            liveQueryRows<BookingOutput>(bookingsRaw.value),
            (booking) => booking.trip_id,
        );
        const ticketsByBooking = groupBy(
            liveQueryRows<TicketRow>(ticketsRaw.value),
            (ticket) => ticket.booking_id,
        );
        const passengersByVoyage = groupBy(
            liveQueryRows<PassengerRow>(passengersRaw.value),
            (passenger) => passenger.voyage_id,
        );

        return liveQueryRows<TripRow>(tripsRaw.value)
            .flatMap((trip) => {
                if (trip.scheduled_departure_at == null) {
                    return [];
                }
                // The collection yields Date objects; ISO strings sort chronologically.
                const departureAt = new Date(trip.scheduled_departure_at).toISOString();
                const ymd = toTimezoneDateYmd(departureAt, programTimezone.value);
                if (
                    ymd == null ||
                    (startYmd.length > 0 && ymd < startYmd) ||
                    (endYmd.length > 0 && ymd > endYmd)
                ) {
                    return [];
                }

                const voyages = voyagesByTrip.get(trip.id) ?? [];
                const bookings = bookingsByTrip.get(trip.id) ?? [];
                const isGone = voyages.some(hasDeparted);

                return [
                    {
                        id: trip.id,
                        departureAt,
                        productName: trip.productName ?? '—',
                        hasDeparted: isGone,
                        ...computeTripAttendance({
                            departureAt,
                            hasDeparted: isGone,
                            bookings,
                            tickets: bookings.flatMap(
                                (booking) => ticketsByBooking.get(booking.id) ?? [],
                            ),
                            passengers: voyages.flatMap(
                                (voyage) => passengersByVoyage.get(voyage.id) ?? [],
                            ),
                        }),
                    },
                ];
            })
            .sort((a, b) => a.departureAt.localeCompare(b.departureAt));
    });

    const totals = computed(() => sumAttendanceCounts(rows.value));

    return { programTimezone, rows, totals, isReady };
}
