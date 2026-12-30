import { and, eq, gte, lt, type InitialQueryBuilder } from '@tanstack/db';
import type { ControlPanelQueryCollections } from './control-panel-collection-types';
import { queryRef } from './live-query-casts';

/** The instants between which trips leave, `to` left out. Without one of them, there is no limit on that side. */
export type DepartureRange = { from?: string; to?: string };

export type DepartureCollections = Pick<
    ControlPanelQueryCollections,
    'trips' | 'bookings' | 'booking_tickets' | 'voyages' | 'passengers'
>;

/** For the `where` of a query on trips. */
export function leavesIn(trip: unknown, { from, to }: DepartureRange) {
    const departureAt = queryRef(trip).scheduled_departure_at;

    // The collections yield `Date` objects.
    return and(from === undefined || gte(departureAt, new Date(from)), to === undefined || lt(departureAt, new Date(to)));
}

/**
 * The trips of a program that leave in a range, for a list to read its part of the season only. Each query below starts
 * from them, and finds the rows of the next table by their index: a filter on the other end would read them all. A page
 * keeps one query per table, so that it still shows the others when one of them could not load.
 *
 * Without a range (`null`), they give the rows of every date, with those that no trip leads to: `trip` is then missing.
 * They start from the table itself, which is up to four times faster for a season.
 */
export function tripsLeaving(
    qb: InitialQueryBuilder,
    { trips }: Pick<DepartureCollections, 'trips'>,
    programId: string,
    range: DepartureRange,
) {
    return qb
        .from({ trip: trips })
        .where(({ trip }) => eq(trip.program_id, programId))
        .where(({ trip }) => leavesIn(trip, range));
}

export function bookingsLeaving(
    qb: InitialQueryBuilder,
    { trips, bookings }: Pick<DepartureCollections, 'trips' | 'bookings'>,
    programId: string,
    range: DepartureRange | null,
) {
    const everyBooking = () =>
        qb
            .from({ booking: bookings })
            .leftJoin({ trip: trips }, ({ booking, trip }) => eq(booking.trip_id, trip.id))
            .where(({ booking }) => eq(booking.program_id, programId));

    return range === null
        ? everyBooking()
        : (tripsLeaving(qb, { trips }, programId, range).innerJoin({ booking: bookings }, ({ trip, booking }) =>
              eq(trip.id, booking.trip_id),
          ) as ReturnType<typeof everyBooking>);
}

export function ticketsLeaving(
    qb: InitialQueryBuilder,
    { trips, bookings, booking_tickets }: Pick<DepartureCollections, 'trips' | 'bookings' | 'booking_tickets'>,
    programId: string,
    range: DepartureRange | null,
) {
    const everyTicket = () =>
        qb
            .from({ ticket: booking_tickets })
            .innerJoin({ booking: bookings }, ({ ticket, booking }) => eq(ticket.booking_id, booking.id))
            .where(({ booking }) => eq(booking.program_id, programId));

    return range === null
        ? everyTicket()
        : (bookingsLeaving(qb, { trips, bookings }, programId, range).innerJoin(
              { ticket: booking_tickets },
              ({ booking, ticket }) => eq(booking.id, ticket.booking_id),
          ) as ReturnType<typeof everyTicket>);
}

/** By their booking: they may be on board another departure than the one that they booked. */
export function bookedPassengersLeaving(
    qb: InitialQueryBuilder,
    { trips, bookings, passengers }: Pick<DepartureCollections, 'trips' | 'bookings' | 'passengers'>,
    programId: string,
    range: DepartureRange | null,
) {
    const everyPassenger = () =>
        qb
            .from({ passenger: passengers })
            .innerJoin({ booking: bookings }, ({ passenger, booking }) => eq(passenger.booking_id, booking.id))
            .where(({ booking }) => eq(booking.program_id, programId));

    return range === null
        ? everyPassenger()
        : (bookingsLeaving(qb, { trips, bookings }, programId, range).innerJoin(
              { passenger: passengers },
              ({ booking, passenger }) => eq(booking.id, passenger.booking_id),
          ) as ReturnType<typeof everyPassenger>);
}

export function voyagesLeaving(
    qb: InitialQueryBuilder,
    { trips, voyages }: Pick<DepartureCollections, 'trips' | 'voyages'>,
    programId: string,
    range: DepartureRange | null,
) {
    const everyVoyage = () =>
        qb
            .from({ voyage: voyages })
            .leftJoin({ trip: trips }, ({ voyage, trip }) => eq(voyage.trip_id, trip.id))
            .where(({ voyage }) => eq(voyage.program_id, programId));

    return range === null
        ? everyVoyage()
        : (tripsLeaving(qb, { trips }, programId, range).innerJoin({ voyage: voyages }, ({ trip, voyage }) =>
              eq(trip.id, voyage.trip_id),
          ) as ReturnType<typeof everyVoyage>);
}

export function passengersLeaving(
    qb: InitialQueryBuilder,
    { trips, voyages, passengers }: Pick<DepartureCollections, 'trips' | 'voyages' | 'passengers'>,
    programId: string,
    range: DepartureRange | null,
) {
    const everyPassenger = () =>
        qb
            .from({ passenger: passengers })
            .innerJoin({ voyage: voyages }, ({ passenger, voyage }) => eq(passenger.voyage_id, voyage.id))
            .where(({ voyage }) => eq(voyage.program_id, programId));

    return range === null
        ? everyPassenger()
        : (voyagesLeaving(qb, { trips, voyages }, programId, range).innerJoin(
              { passenger: passengers },
              ({ voyage, passenger }) => eq(voyage.id, passenger.voyage_id),
          ) as ReturnType<typeof everyPassenger>);
}
