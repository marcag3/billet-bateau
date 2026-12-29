import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, ref, shallowRef, watch } from 'vue';
import { createMemoryHistory, createRouter, useRoute } from 'vue-router';
import { useControlPanelDayBoard } from '../../composables/useControlPanelDayBoard';
import * as controlPanelQueries from '../../powersync/control-panel-queries';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));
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
    ['passengers', { id: 'passenger-1', voyage_id: 'voyage-1', booking_id: 'booking-1', booking_ticket_id: 'ticket-1', name: 'Camille' }],
];

const FULL_CARD = {
    boatType: 'Rabaska',
    route: 'Boucle',
    capacity: 4,
    status: 'ready',
    held: 2,
    passengers: ['Camille'],
    expected: ['Charlie'],
    boats: ['boat-1'],
    guides: ['guide-1'],
};

/** The trip of the day before: a guest still expected. */
const DAY_BEFORE_ROWS: [table: string, row: Row][] = [
    ['trips', { id: 'trip-0', program_id: 'prog-1', product_id: 'product-1', scheduled_departure_at: new Date('2026-07-03T16:00:00Z') }],
    ['bookings', { id: 'booking-0', trip_id: 'trip-0' }],
    ['booking_tickets', { id: 'ticket-0', booking_id: 'booking-0', name: 'Lou' }],
];

async function openBoard(rows: [string, Row][] = []) {
    const names = [
        'programs', 'trips', 'products', 'boat_types', 'water_routes', 'voyages', 'passengers', 'bookings',
        'booking_tickets', 'voyage_boat', 'voyage_guide',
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
        board.tripCards.value?.map((card) => ({
            boatType: card.trip.boatTypeName,
            route: card.trip.waterRouteName,
            capacity: card.trip.capacity,
            status: card.voyage?.status,
            held: card.seats.held,
            passengers: card.peopleOnBoard.map(({ name }) => name),
            expected: card.pendingTickets.map(({ name }) => name),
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
    });

    it.each<[string, (tables: Record<string, ReturnType<typeof localCollection<Row>>>) => void, Partial<typeof FULL_CARD>]>([
        ['a guest who boards', ({ passengers }) => passengers.insert({ id: 'passenger-2', voyage_id: 'voyage-1', booking_id: 'booking-1', booking_ticket_id: 'ticket-2', name: 'Charlie' }), { passengers: ['Camille', 'Charlie'], expected: [] }],
        ['a renamed passenger', ({ passengers }) => passengers.update('passenger-1', (row) => { row.name = 'Alex'; }), { passengers: ['Alex'] }],
        ['an undone boarding', ({ passengers }) => passengers.delete('passenger-1'), { passengers: [], expected: ['Camille', 'Charlie'] }],
        ['a renamed ticket', ({ booking_tickets }) => booking_tickets.update('ticket-2', (row) => { row.name = 'Sam'; }), { expected: ['Sam'] }],
        ['a removed ticket', ({ booking_tickets }) => booking_tickets.delete('ticket-2'), { held: 1, expected: [] }],
        ['a cancelled booking', ({ bookings }) => bookings.update('booking-1', (row) => { row.deleted_at = NOW; }), { held: 1, expected: [] }],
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

    it('shows the trips of another day at once, never those of the day before nor an empty day', async () => {
        const { board, router } = await openBoard([...TRIP_ROWS, ...DAY_BEFORE_ROWS]);
        const seen: unknown[] = [];
        watch(
            [board.selectedDateYmd, board.tripCards],
            ([ymd, cards]) => seen.push([ymd, cards?.map(({ trip }) => trip.id)]),
            { flush: 'sync' },
        );

        await router.push('/prog-1?date=2026-07-03');
        await flushPromises();
        await router.push('/prog-1?date=2026-07-05');
        await flushPromises();

        expect(new Set(seen.map((entry) => JSON.stringify(entry)))).toEqual(
            new Set(['["2026-07-03",["trip-0"]]', '["2026-07-05",[]]']),
        );
        expect(board.tripDateYmds.value).toEqual(['2026-07-03', '2026-07-04']);
    });

    it('takes a trip in or out of the day when another device moves it', async () => {
        const { board, tables } = await openBoard([...TRIP_ROWS, ...DAY_BEFORE_ROWS]);
        const shown = () => board.tripCards.value?.map(({ trip }) => trip.id);
        const move = async (id: string, departureAt: string) => {
            tables.trips.update(id, (row) => { row.scheduled_departure_at = new Date(departureAt); });
            await flushPromises();
        };
        expect(shown()).toEqual(['trip-1']);

        // The first instant of the day in Toronto, then the last one of the day before.
        await move('trip-0', '2026-07-04T04:00:00Z');
        expect(shown()).toEqual(['trip-0', 'trip-1']);
        expect(board.tripCards.value?.[0].pendingTickets.map(({ name }) => name)).toEqual(['Lou']);

        await move('trip-0', '2026-07-04T03:59:59Z');
        expect(shown()).toEqual(['trip-1']);
    });

    it('keeps the trip of an open dialog when the day changes or the trip moves, until it is deleted', async () => {
        const { board, tables, router } = await openBoard([...TRIP_ROWS, ...DAY_BEFORE_ROWS]);
        const { card, isReady } = board.followTripCard(ref('trip-1'));
        expect(card.value?.seats.held).toBe(2);

        await router.push('/prog-1?date=2026-07-03');
        await flushPromises();
        tables.booking_tickets.delete('ticket-2');
        tables.trips.update('trip-1', (row) => { row.scheduled_departure_at = new Date('2026-07-09T16:00:00Z'); });
        await flushPromises();
        expect(card.value?.seats.held).toBe(1);
        expect(card.value?.trip.scheduled_departure_at).toEqual(new Date('2026-07-09T16:00:00Z'));

        tables.trips.delete('trip-1');
        await flushPromises();
        expect(card.value).toBeNull();
        expect(isReady.value).toBe(true);
    });

    it('loads the card of a trip that the day does not show, from the rows of now', async () => {
        const { board, tables } = await openBoard([...TRIP_ROWS, ...DAY_BEFORE_ROWS]);

        tables.booking_tickets.insert({ id: 'ticket-9', booking_id: 'booking-0', name: 'Max' });
        const card = await board.loadCard('trip-0');

        expect(card?.seats).toMatchObject({ capacity: 4, held: 2 });
        expect(await board.loadCard('gone')).toBeNull();
    });

    it.each(['trips', 'products', 'bookings', 'booking_tickets', 'voyages', 'passengers'])(
        'knows no trip while the %s load, on any day, then shows the day',
        async (table) => {
            const { board, router, tables, cards } = await openBoard();
            const rows = [...TRIP_ROWS, ...DAY_BEFORE_ROWS];
            const late = loadingCollection(rows.filter(([name]) => name === table).map(([, row]) => row));
            for (const [name, row] of rows.filter(([name]) => name !== table)) {
                tables[name].insert(row);
            }
            (mocks.context.collections as Record<string, { value: unknown }>)[table].value = late.collection;
            await flushPromises();
            expect(board.tripCards.value).toBeNull();

            await router.push('/prog-1?date=2026-07-03');
            await flushPromises();
            expect(board.tripCards.value).toBeNull();
            expect(board.followTripCard(ref('trip-1')).isReady.value).toBe(false);
            const loaded = board.loadCard('trip-1');

            await router.push('/prog-1?date=2026-07-04');
            await flushPromises();
            late.finish();
            await flushPromises();
            expect(cards()).toEqual([FULL_CARD]);
            expect((await loaded)?.seats.held).toBe(2);
        },
    );

    it('builds the queries once for another program, whose rows arrive later', async () => {
        const { board, tables, router, activeProgramIdRef, cards } = await openBoard(TRIP_ROWS);
        vi.clearAllMocks();

        // As the router of the app does: the active program changes with the address.
        router.afterEach(() => {
            activeProgramIdRef.value = 'prog-2';
        });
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
