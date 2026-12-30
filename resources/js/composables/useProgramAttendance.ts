import { computed, type Ref } from 'vue';
import { useLiveQuery } from './useLiveQuery';
import { eq } from '@tanstack/db';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import {
    bookingsLeaving,
    passengersLeaving,
    ticketsLeaving,
    tripsLeaving,
    voyagesLeaving,
    type DepartureRange,
} from '../powersync/departure-queries';
import { liveQueryRows } from '../powersync/live-query-casts';
import type { BookingOutput } from '../powersync/bookings.collection';
import type { VoyageOutput } from '../powersync/voyages.collection';
import {
    computeTripAttendance,
    sumAttendanceCounts,
    type AttendanceCounts,
} from '../utilities/booking-attendance';
import type { DateRange } from '../utilities/attendance-period-route';
import { programDayRange, resolveProgramTimezone } from '../utilities/program-timezone-datetime';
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
    const programTimezone = computed(() => resolveProgramTimezone(program.value?.timezone));

    /** Null until the program is loaded: its timezone decides which departures count. */
    const departures = computed((): DepartureRange | null => {
        const { startYmd, endYmd } = range.value;
        return program.value && {
            ...(startYmd !== '' && { from: programDayRange(startYmd, programTimezone.value).from }),
            ...(endYmd !== '' && { to: programDayRange(endYmd, programTimezone.value).to }),
        };
    });

    const { data: tripsRaw } = useLiveQuery(
        (qb) => {
            const trips = collections.trips.value;
            const products = collections.products.value;
            const pid = activeProgramIdRef.value.trim();
            if (!trips || !products || !pid || !departures.value) {
                return undefined;
            }
            return tripsLeaving(qb, { trips }, pid, departures.value)
                .leftJoin({ product: products }, ({ trip, product }) =>
                    eq(trip.product_id, product.id),
                )
                .select(({ trip, product }) => ({
                    id: trip.id,
                    scheduled_departure_at: trip.scheduled_departure_at,
                    productName: product.name,
                }));
        },
        [collections.trips, collections.products, activeProgramIdRef, departures],
    );

    const { data: voyagesRaw } = useLiveQuery(
        (qb) => {
            const trips = collections.trips.value;
            const voyages = collections.voyages.value;
            const pid = activeProgramIdRef.value.trim();
            return trips && voyages && pid && departures.value
                ? voyagesLeaving(qb, { trips, voyages }, pid, departures.value).select(({ voyage }) => ({
                      id: voyage.id,
                      trip_id: voyage.trip_id,
                      status: voyage.status,
                  }))
                : undefined;
        },
        [collections.trips, collections.voyages, activeProgramIdRef, departures],
    );

    const { data: bookingsRaw } = useLiveQuery(
        (qb) => {
            const trips = collections.trips.value;
            const bookings = collections.bookings.value;
            const pid = activeProgramIdRef.value.trim();
            return trips && bookings && pid && departures.value
                ? bookingsLeaving(qb, { trips, bookings }, pid, departures.value).select(({ booking }) => ({
                      id: booking.id,
                      trip_id: booking.trip_id,
                      deleted_at: booking.deleted_at,
                      cancelled_by: booking.cancelled_by,
                      cancelled_by_voyage_id: booking.cancelled_by_voyage_id,
                      confirmation_expires_at: booking.confirmation_expires_at,
                  }))
                : undefined;
        },
        [collections.trips, collections.bookings, activeProgramIdRef, departures],
    );

    const { data: ticketsRaw } = useLiveQuery(
        (qb) => {
            const trips = collections.trips.value;
            const bookings = collections.bookings.value;
            const booking_tickets = collections.booking_tickets.value;
            const pid = activeProgramIdRef.value.trim();
            return trips && bookings && booking_tickets && pid && departures.value
                ? ticketsLeaving(qb, { trips, bookings, booking_tickets }, pid, departures.value).select(({ ticket }) => ({
                      id: ticket.id,
                      booking_id: ticket.booking_id,
                      released_at: ticket.released_at,
                  }))
                : undefined;
        },
        [collections.trips, collections.bookings, collections.booking_tickets, activeProgramIdRef, departures],
    );

    const { data: passengersRaw } = useLiveQuery(
        (qb) => {
            const trips = collections.trips.value;
            const voyages = collections.voyages.value;
            const passengers = collections.passengers.value;
            const pid = activeProgramIdRef.value.trim();
            return trips && voyages && passengers && pid && departures.value
                ? passengersLeaving(qb, { trips, voyages, passengers }, pid, departures.value).select(({ passenger }) => ({
                      id: passenger.id,
                      voyage_id: passenger.voyage_id,
                      booking_id: passenger.booking_id,
                      booking_ticket_id: passenger.booking_ticket_id,
                  }))
                : undefined;
        },
        [collections.trips, collections.voyages, collections.passengers, activeProgramIdRef, departures],
    );

    /** Null until everything is loaded: one missing part makes the counts wrong. */
    const rows = computed((): TripAttendanceRow[] | null => {
        const trips = liveQueryRows<TripRow>(tripsRaw.value);
        const voyages = liveQueryRows<VoyageOutput>(voyagesRaw.value);
        const bookings = liveQueryRows<BookingOutput>(bookingsRaw.value);
        const tickets = liveQueryRows<TicketRow>(ticketsRaw.value);
        const passengers = liveQueryRows<PassengerRow>(passengersRaw.value);
        if (
            trips === null ||
            voyages === null ||
            bookings === null ||
            tickets === null ||
            passengers === null
        ) {
            return null;
        }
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
