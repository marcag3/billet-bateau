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

    const { data: tripsRaw } = useLiveQuery(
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

    const { data: voyagesRaw } = useLiveQuery(
        (qb) => {
            const col = collections.voyages.value;
            const pid = activeProgramIdRef.value.trim();
            return col && pid
                ? qb.from({ v: col }).where(({ v }) => eq(v.program_id, pid))
                : undefined;
        },
        [collections.voyages, activeProgramIdRef],
    );

    const { data: bookingsRaw } = useLiveQuery(
        (qb) => {
            const col = collections.bookings.value;
            const pid = activeProgramIdRef.value.trim();
            return col && pid
                ? qb.from({ b: col }).where(({ b }) => eq(b.program_id, pid))
                : undefined;
        },
        [collections.bookings, activeProgramIdRef],
    );

    const { data: ticketsRaw } = useLiveQuery(
        (qb) => {
            const col = collections.booking_tickets.value;
            return col ? qb.from({ bt: col }) : undefined;
        },
        [collections.booking_tickets],
    );

    const { data: passengersRaw } = useLiveQuery(
        (qb) => {
            const col = collections.passengers.value;
            return col ? qb.from({ pa: col }) : undefined;
        },
        [collections.passengers],
    );

    const programTimezone = computed(() => resolveProgramTimezone(program.value?.timezone));

    /**
     * Null until everything is loaded: one missing part makes the counts wrong, and the timezone of the program
     * decides which departures count.
     */
    const rows = computed((): TripAttendanceRow[] | null => {
        const trips = liveQueryRows<TripRow>(tripsRaw.value);
        const voyages = liveQueryRows<VoyageOutput>(voyagesRaw.value);
        const bookings = liveQueryRows<BookingOutput>(bookingsRaw.value);
        const tickets = liveQueryRows<TicketRow>(ticketsRaw.value);
        const passengers = liveQueryRows<PassengerRow>(passengersRaw.value);
        if (
            program.value === null ||
            trips === null ||
            voyages === null ||
            bookings === null ||
            tickets === null ||
            passengers === null
        ) {
            return null;
        }
        const { startYmd, endYmd } = range.value;
        const voyagesByTrip = groupBy(voyages, (voyage) => voyage.trip_id);
        const bookingsByTrip = groupBy(bookings, (booking) => booking.trip_id);
        const ticketsByBooking = groupBy(tickets, (ticket) => ticket.booking_id);
        const passengersByVoyage = groupBy(passengers, (passenger) => passenger.voyage_id);

        return trips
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

                const tripVoyages = voyagesByTrip.get(trip.id) ?? [];
                const tripBookings = bookingsByTrip.get(trip.id) ?? [];
                const isGone = tripVoyages.some(hasDeparted);

                return [
                    {
                        id: trip.id,
                        departureAt,
                        productName: trip.productName ?? '—',
                        hasDeparted: isGone,
                        ...computeTripAttendance({
                            departureAt,
                            hasDeparted: isGone,
                            bookings: tripBookings,
                            tickets: tripBookings.flatMap(
                                (booking) => ticketsByBooking.get(booking.id) ?? [],
                            ),
                            passengers: tripVoyages.flatMap(
                                (voyage) => passengersByVoyage.get(voyage.id) ?? [],
                            ),
                        }),
                    },
                ];
            })
            .sort((a, b) => a.departureAt.localeCompare(b.departureAt));
    });

    const totals = computed(() => rows.value && sumAttendanceCounts(rows.value));

    return { programTimezone, rows, totals };
}
