import { createLiveQueryCollection, type Context, type InitialQueryBuilder, type QueryBuilder } from '@tanstack/db';
import { describe, expect, it } from 'vitest';
import {
    bookedPassengersLeaving,
    bookingsLeaving,
    passengersLeaving,
    ticketsLeaving,
    tripsLeaving,
    voyagesLeaving,
    type DepartureCollections,
    type DepartureRange,
} from '../../powersync/departure-queries';
import { localCollection } from '../mocks/local-collection';

/**
 * One trip a day, with its booking, its ticket, its voyage and its passenger, all named after the day. The same without a
 * trip, and in another program.
 */
const DAYS = ['14', '15', '16'];
const program_id = 'program-1';
const elsewhere = { id: 'elsewhere', program_id: 'program-2' };
const ofTrips = localCollection([
    ...DAYS.map((id) => ({ id, program_id, trip_id: id })),
    { id: 'without-a-trip', program_id, trip_id: null },
    { ...elsewhere, trip_id: 'elsewhere' },
]);
const ofThose = localCollection(
    [...DAYS, 'without-a-trip', 'elsewhere'].map((id) => ({ id, booking_id: id, voyage_id: id })),
);
const collections = {
    trips: localCollection([
        ...DAYS.map((day) => ({ id: day, program_id, scheduled_departure_at: new Date(`2026-06-${day}T04:00:00Z`) })),
        { id: 'without-a-date', program_id, scheduled_departure_at: null },
        { ...elsewhere, scheduled_departure_at: new Date('2026-06-15T04:00:00Z') },
    ]),
    bookings: ofTrips,
    voyages: ofTrips,
    booking_tickets: ofThose,
    passengers: ofThose,
} as unknown as DepartureCollections;

type Read = (qb: InitialQueryBuilder, range: DepartureRange) => QueryBuilder<Context>;
type ReadEveryDate = (qb: InitialQueryBuilder, range: DepartureRange | null) => QueryBuilder<Context>;

const OF_TRIPS: Record<string, ReadEveryDate> = {
    bookings: (qb, range) =>
        bookingsLeaving(qb, collections, program_id, range).select(({ booking }) => ({ id: booking.id })),
    tickets: (qb, range) =>
        ticketsLeaving(qb, collections, program_id, range).select(({ ticket }) => ({ id: ticket.id })),
    voyages: (qb, range) =>
        voyagesLeaving(qb, collections, program_id, range).select(({ voyage }) => ({ id: voyage.id })),
    passengers: (qb, range) =>
        passengersLeaving(qb, collections, program_id, range).select(({ passenger }) => ({ id: passenger.id })),
    'booked passengers': (qb, range) =>
        bookedPassengersLeaving(qb, collections, program_id, range).select(({ passenger }) => ({ id: passenger.id })),
};
const trips: Read = (qb, range) =>
    tripsLeaving(qb, collections, program_id, range).select(({ trip }) => ({ id: trip.id }));

async function idsOf(query: (qb: InitialQueryBuilder) => QueryBuilder<Context>): Promise<string[]> {
    const live = createLiveQueryCollection({ query, startSync: true });
    await live.preload();

    return live.toArray.map((row) => String(row.id)).sort();
}

describe.each([['trips', trips], ...Object.entries(OF_TRIPS)] as [string, Read][])('the %s of the departures', (name, read) => {
    it('are those between two instants, the last one left out', async () => {
        const day = { from: '2026-06-15T04:00:00Z', to: '2026-06-16T04:00:00Z' };

        expect(await idsOf((qb) => read(qb, day))).toEqual(['15']);
    });

    it('have no limit on a side without an instant', async () => {
        expect(await idsOf((qb) => read(qb, { from: '2026-06-15T04:00:00Z' }))).toEqual(['15', '16']);
        expect(await idsOf((qb) => read(qb, { to: '2026-06-15T04:00:00Z' }))).toEqual(['14']);
        expect(await idsOf((qb) => read(qb, {}))).toEqual(name === 'trips' ? [...DAYS, 'without-a-date'] : DAYS);
    });
});

it.each(Object.entries(OF_TRIPS))('without a range, the %s are those of the program, even without a trip', async (_name, read) => {
    expect(await idsOf((qb) => read(qb, null))).toEqual([...DAYS, 'without-a-trip']);
});
