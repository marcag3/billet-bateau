import { createLiveQueryCollection, type InitialQueryBuilder } from '@tanstack/db';
import { describe, expect, it } from 'vitest';
import {
    bookingsLeaving,
    passengersLeaving,
    ticketsLeaving,
    tripsLeaving,
    voyagesLeaving,
    type DepartureCollections,
    type DepartureRange,
} from '../../powersync/departure-queries';
import { localCollection } from '../mocks/local-collection';

/** One trip a day, with its booking, its ticket, its voyage and its passenger, all named after the day. */
const DAYS = ['14', '15', '16'];
const program_id = 'program-1';
const collections = {
    trips: localCollection([
        ...DAYS.map((day) => ({ id: day, program_id, scheduled_departure_at: new Date(`2026-06-${day}T04:00:00Z`) })),
        { id: 'without-a-date', program_id, scheduled_departure_at: null },
        { id: 'elsewhere', program_id: 'program-2', scheduled_departure_at: new Date('2026-06-15T04:00:00Z') },
    ]),
    bookings: localCollection([...DAYS, 'elsewhere'].map((id) => ({ id, trip_id: id }))),
    booking_tickets: localCollection([...DAYS, 'elsewhere'].map((id) => ({ id, booking_id: id }))),
    voyages: localCollection([...DAYS, 'elsewhere'].map((id) => ({ id, trip_id: id }))),
    passengers: localCollection([...DAYS, 'elsewhere'].map((id) => ({ id, voyage_id: id }))),
} as unknown as DepartureCollections;

const QUERIES = {
    trips: (qb: InitialQueryBuilder, range: DepartureRange) =>
        tripsLeaving(qb, collections, program_id, range).select(({ trip }) => ({ id: trip.id })),
    bookings: (qb: InitialQueryBuilder, range: DepartureRange) =>
        bookingsLeaving(qb, collections, program_id, range).select(({ booking }) => ({ id: booking.id })),
    tickets: (qb: InitialQueryBuilder, range: DepartureRange) =>
        ticketsLeaving(qb, collections, program_id, range).select(({ ticket }) => ({ id: ticket.id })),
    voyages: (qb: InitialQueryBuilder, range: DepartureRange) =>
        voyagesLeaving(qb, collections, program_id, range).select(({ voyage }) => ({ id: voyage.id })),
    passengers: (qb: InitialQueryBuilder, range: DepartureRange) =>
        passengersLeaving(qb, collections, program_id, range).select(({ passenger }) => ({ id: passenger.id })),
};

async function read(name: keyof typeof QUERIES, range: DepartureRange): Promise<string[]> {
    const live = createLiveQueryCollection({ query: (qb) => QUERIES[name](qb, range), startSync: true });
    await live.preload();

    return live.toArray.map(({ id }) => id).sort();
}

describe.each(Object.keys(QUERIES) as (keyof typeof QUERIES)[])('the %s of the departures', (name) => {
    it('are those between two instants, the last one left out', async () => {
        expect(await read(name, { from: '2026-06-15T04:00:00Z', to: '2026-06-16T04:00:00Z' })).toEqual(['15']);
    });

    it('have no limit on a side without an instant', async () => {
        expect(await read(name, { from: '2026-06-15T04:00:00Z' })).toEqual(['15', '16']);
        expect(await read(name, { to: '2026-06-15T04:00:00Z' })).toEqual(['14']);
        expect(await read(name, {})).toEqual(name === 'trips' ? [...DAYS, 'without-a-date'] : DAYS);
    });
});
