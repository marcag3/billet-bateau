import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, ref, shallowRef } from 'vue';
import { createMemoryHistory, createRouter, useRoute } from 'vue-router';
import { useControlPanelDayBoard } from '../../composables/useControlPanelDayBoard';
import * as controlPanelQueries from '../../powersync/control-panel-queries';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => mocks.context }));
vi.mock('../../powersync/control-panel-queries', { spy: true });

enableAutoUnmount(afterEach);

type Row = { id: string } & Record<string, unknown>;

const NOW = '2026-07-04T15:00:00Z';

/** A trip with a boarded guest and one still expected, parents first. */
const TRIP_ROWS: [table: string, row: Row][] = [
    ['boat_types', { id: 'type-1', name: 'Rabaska' }],
    ['water_routes', { id: 'route-1', name: 'Boucle', duration_minutes: 60, preparation_minutes: 15 }],
    ['products', { id: 'product-1', name: 'Rabaska · Boucle', capacity: 4, boat_type_id: 'type-1', water_route_id: 'route-1' }],
    ['trips', { id: 'trip-1', program_id: 'prog-1', product_id: 'product-1', scheduled_departure_at: new Date('2026-07-04T16:00:00Z') }],
    ['bookings', { id: 'booking-1', trip_id: 'trip-1' }],
    ['booking_tickets', { id: 'ticket-1', booking_id: 'booking-1', name: 'Camille' }],
    ['booking_tickets', { id: 'ticket-2', booking_id: 'booking-1', name: 'Charlie' }],
    ['voyages', { id: 'voyage-1', trip_id: 'trip-1', water_route_id: 'route-1', status: 'ready' }],
    ['voyage_boat', { id: 'vb-1', voyage_id: 'voyage-1', boat_id: 'boat-1' }],
    ['voyage_guide', { id: 'vg-1', voyage_id: 'voyage-1', guide_id: 'guide-1' }],
    ['check_ins', { id: 'booking-1', booking_id: 'booking-1', voyage_id: 'voyage-1' }],
    ['passengers', { id: 'passenger-1', voyage_id: 'voyage-1', booking_id: 'booking-1', booking_ticket_id: 'ticket-1', name: 'Camille' }],
];

const FULL_CARD = {
    boatType: 'Rabaska',
    route: 'Boucle',
    capacity: 4,
    status: 'ready',
    booked: 2,
    passengers: ['Camille'],
    expected: ['Charlie'],
    boats: ['boat-1'],
    guides: ['guide-1'],
};

async function openBoard(rows: [string, Row][] = []) {
    const names = [
        'programs', 'trips', 'products', 'boat_types', 'water_routes', 'voyages', 'passengers', 'bookings',
        'booking_tickets', 'voyage_boat', 'voyage_guide', 'check_ins',
    ];
    const tables = Object.fromEntries(
        names.map((name) => [name, localCollection<Row>(rows.filter(([table]) => table === name).map(([, row]) => row))]),
    );
    const activeProgramIdRef = ref('prog-1');
    mocks.context = {
        activeProgramIdRef,
        collections: Object.fromEntries(names.map((name) => [name, shallowRef(tables[name])])),
    };
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:programId', component: {} }] });
    await router.push('/prog-1?date=2026-07-04');

    let board!: ReturnType<typeof useControlPanelDayBoard>;
    mount(
        {
            setup() {
                const route = useRoute();
                board = useControlPanelDayBoard(computed(() => String(route.params.programId)), ref(Date.parse(NOW)));
                return () => null;
            },
        },
        { global: { plugins: [router] } },
    );
    await flushPromises();

    const cards = () =>
        board.tripCards.value.map((card) => ({
            boatType: card.trip.boatTypeName,
            route: card.trip.waterRouteName,
            capacity: card.trip.capacity,
            status: card.voyage?.status,
            booked: card.bookedCount,
            passengers: card.passengers.map(({ name }) => name),
            expected: card.pendingBookingGroups.flatMap(({ tickets }) => tickets.map(({ name }) => name)),
            boats: card.initialBoatIds,
            guides: card.initialGuideIds,
        }));

    return { board, tables, router, activeProgramIdRef, cards };
}

describe('useControlPanelDayBoard', () => {
    beforeEach(() => vi.clearAllMocks());

    it.each([
        ['parents first', TRIP_ROWS],
        ['children first', [...TRIP_ROWS].reverse()],
    ])('fills an empty board as the rows arrive one by one, %s', async (_order, rows) => {
        const { board, tables, cards } = await openBoard();
        expect(cards()).toEqual([]);

        for (const [table, row] of rows) {
            tables[table].insert(row);
            await flushPromises();
        }

        expect(cards()).toEqual([FULL_CARD]);
        expect(board.tripDateYmds.value).toEqual(['2026-07-04']);
        expect(board.isReady.value).toBe(true);
    });

    it.each<[string, (tables: Record<string, ReturnType<typeof localCollection<Row>>>) => void, Partial<typeof FULL_CARD>]>([
        ['a guest who boards', ({ passengers }) => passengers.insert({ id: 'passenger-2', voyage_id: 'voyage-1', booking_id: 'booking-1', booking_ticket_id: 'ticket-2', name: 'Charlie' }), { passengers: ['Camille', 'Charlie'], expected: [] }],
        ['a renamed passenger', ({ passengers }) => passengers.update('passenger-1', (row) => { row.name = 'Alex'; }), { passengers: ['Alex'] }],
        ['an undone boarding', ({ passengers }) => passengers.delete('passenger-1'), { passengers: [], expected: ['Camille', 'Charlie'] }],
        ['a renamed ticket', ({ booking_tickets }) => booking_tickets.update('ticket-2', (row) => { row.name = 'Sam'; }), { expected: ['Sam'] }],
        ['a removed ticket', ({ booking_tickets }) => booking_tickets.delete('ticket-2'), { booked: 1, expected: [] }],
        ['a cancelled booking', ({ bookings }) => bookings.update('booking-1', (row) => { row.deleted_at = NOW; }), { booked: 0, expected: [] }],
        ['a departure', ({ voyages }) => voyages.update('voyage-1', (row) => { row.status = 'underway'; }), { status: 'underway' }],
        ['a removed departure', ({ voyages }) => voyages.delete('voyage-1'), { status: undefined, passengers: [], expected: ['Camille', 'Charlie'], boats: [], guides: [] }],
        ['another boat', ({ voyage_boat }) => voyage_boat.update('vb-1', (row) => { row.boat_id = 'boat-2'; }), { boats: ['boat-2'] }],
        ['a removed boat', ({ voyage_boat }) => voyage_boat.delete('vb-1'), { boats: [] }],
        ['a removed guide', ({ voyage_guide }) => voyage_guide.delete('vg-1'), { guides: [] }],
        ['another capacity', ({ products }) => products.update('product-1', (row) => { row.capacity = 6; }), { capacity: 6 }],
    ])('shows %s without building the queries again', async (_change, change, expected) => {
        const { tables, cards } = await openBoard(TRIP_ROWS);
        expect(cards()).toEqual([FULL_CARD]);
        vi.clearAllMocks();

        change(tables);
        await flushPromises();

        expect(cards()).toEqual([{ ...FULL_CARD, ...expected }]);
        expect(controlPanelQueries.buildControlPanelTripCardsQuery).not.toHaveBeenCalled();
        expect(controlPanelQueries.buildProgramTripDepartureRowsQuery).not.toHaveBeenCalled();
    });

    it.each([
        ['both dates', '2026-10-31', { startYmd: '2026-05-01', endYmd: '2026-10-31' }],
        ['no end date', null, { startYmd: '', endYmd: '' }],
    ])('limits the days to those of a program with %s', async (_dates, end_date, expected) => {
        const { board } = await openBoard([['programs', { id: 'prog-1', start_date: '2026-05-01', end_date }]]);

        expect(board.programDateBounds.value).toEqual(expected);
    });

    it('builds the queries once for another program, whose rows arrive later', async () => {
        const { board, tables, router, activeProgramIdRef, cards } = await openBoard(TRIP_ROWS);
        vi.clearAllMocks();

        // The router guard sets the active program before the address changes.
        activeProgramIdRef.value = 'prog-2';
        await flushPromises();
        await router.push('/prog-2?date=2026-07-04');
        await flushPromises();
        expect(cards()).toEqual([]);
        expect(board.tripDateYmds.value).toEqual([]);
        expect(controlPanelQueries.buildControlPanelTripCardsQuery).toHaveBeenCalledOnce();
        expect(controlPanelQueries.buildProgramTripDepartureRowsQuery).toHaveBeenCalledOnce();

        tables.trips.insert({ id: 'trip-2', program_id: 'prog-2', product_id: 'product-1', scheduled_departure_at: new Date('2026-07-04T17:00:00Z') });
        tables.voyages.insert({ id: 'voyage-2', trip_id: 'trip-2', status: 'ready' });
        tables.passengers.insert({ id: 'passenger-2', voyage_id: 'voyage-2', name: 'Noa' });
        await flushPromises();

        expect(cards()).toMatchObject([{ status: 'ready', passengers: ['Noa'] }]);
        expect(board.tripDateYmds.value).toEqual(['2026-07-04']);
    });
});
