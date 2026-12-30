import { eq, gte, lt, type InitialQueryBuilder } from '@tanstack/db';
import type { ControlPanelQueryCollections } from './control-panel-collection-types';
import { queryRef } from './live-query-casts';

/** The instants between which trips leave, `to` left out. Without one of them, there is no limit on that side. */
export type DepartureRange = { from?: string; to?: string };

export type DepartureCollections = Pick<
    ControlPanelQueryCollections,
    'trips' | 'bookings' | 'booking_tickets' | 'voyages' | 'passengers'
>;

/**
 * The trips of a program that leave in a range, for a list to read its part of the season only. Each query below starts
 * from them, and finds the rows of the next table by their index: a filter on the other end would read them all. A page
 * keeps one query per table, so that it still shows the others when one of them could not load.
 */
export function tripsLeaving(
    qb: InitialQueryBuilder,
    { trips }: Pick<DepartureCollections, 'trips'>,
    programId: string,
    { from, to }: DepartureRange,
) {
    let query = qb.from({ trip: trips }).where(({ trip }) => eq(trip.program_id, programId));
    // The collections yield `Date` objects.
    if (from !== undefined) {
        query = query.where(({ trip }) => gte(queryRef(trip).scheduled_departure_at, new Date(from)));
    }
    if (to !== undefined) {
        query = query.where(({ trip }) => lt(queryRef(trip).scheduled_departure_at, new Date(to)));
    }

    return query;
}

export function bookingsLeaving(
    qb: InitialQueryBuilder,
    cols: Pick<DepartureCollections, 'trips' | 'bookings'>,
    programId: string,
    range: DepartureRange,
) {
    return tripsLeaving(qb, cols, programId, range).innerJoin({ booking: cols.bookings }, ({ trip, booking }) =>
        eq(trip.id, booking.trip_id),
    );
}

export function ticketsLeaving(
    qb: InitialQueryBuilder,
    cols: Pick<DepartureCollections, 'trips' | 'bookings' | 'booking_tickets'>,
    programId: string,
    range: DepartureRange,
) {
    return bookingsLeaving(qb, cols, programId, range).innerJoin({ ticket: cols.booking_tickets }, ({ booking, ticket }) =>
        eq(booking.id, ticket.booking_id),
    );
}

export function voyagesLeaving(
    qb: InitialQueryBuilder,
    cols: Pick<DepartureCollections, 'trips' | 'voyages'>,
    programId: string,
    range: DepartureRange,
) {
    return tripsLeaving(qb, cols, programId, range).innerJoin({ voyage: cols.voyages }, ({ trip, voyage }) =>
        eq(trip.id, voyage.trip_id),
    );
}

export function passengersLeaving(
    qb: InitialQueryBuilder,
    cols: Pick<DepartureCollections, 'trips' | 'voyages' | 'passengers'>,
    programId: string,
    range: DepartureRange,
) {
    return voyagesLeaving(qb, cols, programId, range).innerJoin({ passenger: cols.passengers }, ({ voyage, passenger }) =>
        eq(voyage.id, passenger.voyage_id),
    );
}
