import { createLiveQueryCollection, Query, type IR } from '@tanstack/db';
import { describe, expect, it, vi } from 'vitest';
import {
    areControlPanelQueryCollectionsReady,
    buildControlPanelTripCardsQuery,
    buildProgramTripDepartureRowsQuery,
    buildProgramTripsJoinedSubquery,
    mapControlPanelTripCardRow,
    seatsByTripId,
    tripDepartureMatchesLocalDateYmd,
    type TripScope,
} from '../../powersync/control-panel-queries';
import type { ControlPanelQueryCollections } from '../../powersync/control-panel-collection-types';
import {
    reduceTripDepartureDateYmds,
} from '../../utilities/control-panel-day-board';
import seatOccupancy from '../../../../tests/Fixtures/seat-occupancy-cases.json';
import { localCollection } from '../mocks/local-collection';

function mockCollection(name: string): { table: string; isReady: () => boolean } {
    return { table: name, isReady: () => true };
}

function mockQueryBuilder() {
    const chain = {
        where: vi.fn(() => chain),
        fn: { where: vi.fn(() => chain) },
        innerJoin: vi.fn(() => chain),
        leftJoin: vi.fn(() => chain),
        join: vi.fn(() => chain),
        select: vi.fn(() => chain),
        orderBy: vi.fn(() => chain),
        limit: vi.fn(() => chain),
        findOne: vi.fn(() => chain),
        from: vi.fn(() => chain),
    };
    return chain;
}

const allCollections = {
    trips: mockCollection('trips'),
    products: mockCollection('products'),
    boat_types: mockCollection('boat_types'),
    water_routes: mockCollection('water_routes'),
    voyages: mockCollection('voyages'),
    passengers: mockCollection('passengers'),
    bookings: mockCollection('bookings'),
    booking_tickets: mockCollection('booking_tickets'),
    voyage_boat: mockCollection('voyage_boat'),
    voyage_guide: mockCollection('voyage_guide'),
};

type Row = { id: string } & Record<string, unknown>;

/** Card of `trip-1`, read by the live query from these rows. */
async function loadTripCardRow(
    rows: Pick<
        Record<keyof ControlPanelQueryCollections, Row[]>,
        'voyages' | 'passengers' | 'bookings' | 'booking_tickets'
    > &
        Partial<Record<'water_routes', Row[]>>,
) {
    const allRows: Record<keyof ControlPanelQueryCollections, Row[]> = {
        trips: [
            {
                id: 'trip-1',
                program_id: 'prog-1',
                product_id: 'product-1',
                scheduled_departure_at: new Date('2026-07-04T16:00:00Z'),
            },
        ],
        products: [
            { id: 'product-1', capacity: 10, boat_type_id: 'type-1', water_route_id: 'route-1' },
        ],
        boat_types: [{ id: 'type-1', name: 'Rabaska' }],
        water_routes: [{ id: 'route-1', name: 'Loop' }],
        voyage_boat: [],
        voyage_guide: [],
        ...rows,
    };
    const collections = Object.fromEntries(
        Object.entries(allRows).map(([name, data]) => [name, localCollection(data)]),
    ) as unknown as ControlPanelQueryCollections;

    const cards = createLiveQueryCollection((qb) =>
        buildControlPanelTripCardsQuery(qb, collections, 'prog-1', { tripIds: ['trip-1'] }),
    );
    await cards.preload();

    return cards.toArray[0];
}

type TicketFixture = { id: string; booking_id: string; booking_deleted_at?: string | null } & Record<string, unknown>;

/** Tickets as the query gives them: under their booking, which holds its dates. */
function bookingsOf(tickets: TicketFixture[]) {
    const absent = { deleted_at: null, attendance_confirmed_at: null, confirmation_expires_at: null };

    return [...new Set(tickets.map(({ booking_id }) => booking_id))].map((id) => {
        const own = tickets.filter(({ booking_id }) => booking_id === id);
        return {
            ...absent,
            id,
            deleted_at: own[0].booking_deleted_at ?? null,
            tickets: own.map(({ booking_deleted_at: _deletedAt, ...ticket }) => ({ ticket_type_id: null, released_at: null, ...ticket })),
        };
    });
}

/** Each query nested in the `select` of another, at any depth. */
function includesOf(query: IR.QueryIR): IR.IncludesSubquery[] {
    return Object.values(query.select ?? {})
        .filter((value): value is IR.IncludesSubquery => (value as { type?: string }).type === 'includesSubquery')
        .flatMap((include) => [include, ...includesOf(include.query)]);
}

const TZ = 'America/Toronto';
const NOW_MS = Date.parse('2026-07-04T15:58:00Z');

describe('control-panel-queries', () => {
    it('tripDepartureMatchesLocalDateYmd compares local calendar day', () => {
        expect(
            tripDepartureMatchesLocalDateYmd('2026-06-05T12:00:00.000Z', '2026-06-05', TZ),
        ).toBe(true);
        expect(
            tripDepartureMatchesLocalDateYmd('2026-06-05T12:00:00.000Z', '2026-06-06', TZ),
        ).toBe(false);
        expect(tripDepartureMatchesLocalDateYmd(null, '2026-06-05', TZ)).toBe(false);
    });

    it('areControlPanelQueryCollectionsReady requires program id and collections', () => {
        expect(areControlPanelQueryCollectionsReady(allCollections as never, 'prog-1')).toBe(true);
        expect(areControlPanelQueryCollectionsReady(allCollections as never, '   ')).toBe(false);
        expect(
            areControlPanelQueryCollectionsReady(
                { ...allCollections, trips: undefined } as never,
                'prog-1',
            ),
        ).toBe(false);
        expect(
            areControlPanelQueryCollectionsReady(
                {
                    ...allCollections,
                    voyages: { table: 'voyages', isReady: () => false },
                } as never,
                'prog-1',
            ),
        ).toBe(true);
    });

    it('buildProgramTripsJoinedSubquery chains join and program filter', () => {
        const qb = mockQueryBuilder();
        buildProgramTripsJoinedSubquery(qb as never, allCollections as never, 'prog-1');
        expect(qb.from).toHaveBeenCalled();
        expect(qb.where).toHaveBeenCalled();
        expect(qb.fn.where).not.toHaveBeenCalled();
    });

    it('buildProgramTripDepartureRowsQuery selects departure timestamps for program', () => {
        const qb = mockQueryBuilder();
        buildProgramTripDepartureRowsQuery(
            qb as never,
            allCollections.trips as never,
            'prog-1',
        );
        expect(qb.from).toHaveBeenCalled();
        expect(qb.where).toHaveBeenCalled();
        expect(qb.select).toHaveBeenCalled();
    });

    it('reduceTripDepartureDateYmds collects unique local calendar days', () => {
        expect(
            reduceTripDepartureDateYmds(
            [
                { scheduled_departure_at: '2026-06-05T12:00:00.000Z' },
                { scheduled_departure_at: '2026-06-05T18:00:00.000Z' },
                { scheduled_departure_at: '2026-06-06T12:00:00.000Z' },
                { scheduled_departure_at: null },
            ],
            TZ,
            ),
        ).toEqual(['2026-06-05', '2026-06-06']);
    });

    it('buildControlPanelTripCardsQuery orders day trips with nested voyage includes', () => {
        const qb = mockQueryBuilder();
        buildControlPanelTripCardsQuery(qb as never, allCollections as never, 'prog-1', { tripIds: ['trip-1'] });
        expect(qb.from).toHaveBeenCalled();
        expect(qb.orderBy).toHaveBeenCalled();
        expect(qb.select).toHaveBeenCalled();

        type TopSelectFn = (ctx: { trip: { id: string } }) => Record<string, unknown>;
        const topSelect = (qb.select.mock.calls.at(-1) as unknown as [TopSelectFn] | undefined)?.[0];
        expect(topSelect).toEqual(expect.any(Function));
        const topProjection = topSelect!({ trip: { id: 'trip-1' } });
        expect(topProjection).toHaveProperty('bookings');
        expect(topProjection).toHaveProperty('voyages');
        expect(topProjection).not.toHaveProperty('passengers');
        expect(topProjection).not.toHaveProperty('voyageBoatPivotIds');
        expect(topProjection).not.toHaveProperty('voyageGuidePivotIds');
        expect(qb.findOne).not.toHaveBeenCalled();
    });

    it('mapControlPanelTripCardRow maps nested voyage pivots for depart modal', () => {
        const mapped = mapControlPanelTripCardRow({
            id: 'trip-1',
            program_id: 'prog-1',
            voyages: [{
                id: 'v1',
                program_id: 'prog-1',
                user_id: null,
                trip_id: 'trip-1',
                water_route_id: 'wr-1',
                scheduled_departure_at: null,
                started_at: null,
                arrived_at: null,
                status: null,
                passengers: [],
                voyageBoatPivotIds: [
                    { id: 'vb-1', boat_id: 'boat-a' },
                    { id: 'vb-2', boat_id: 'boat-b' },
                ],
                voyageGuidePivotIds: [{ id: 'vg-1', guide_id: 'guide-x' }],
            }],
            bookings: [],
        } as never, NOW_MS);

        expect(mapped.voyage?.id).toBe('v1');
        expect(mapped.initialBoatIds).toEqual(['boat-a', 'boat-b']);
        expect(mapped.initialGuideIds).toEqual(['guide-x']);
    });

    it('mapControlPanelTripCardRow maps the voyage and its passengers after depart', () => {
        const mapped = mapControlPanelTripCardRow({
            id: '01kswq5ryy30ymzwwrmt7hzwfj',
            program_id: 'prog-1',
            voyages: [
                {
                    id: 'v1',
                    program_id: 'prog-1',
                    user_id: null,
                    trip_id: '01kswq5ryy30ymzwwrmt7hzwfj',
                    water_route_id: 'wr-1',
                    scheduled_departure_at: null,
                    started_at: null,
                    arrived_at: null,
                    status: 'underway',
                    passengers: [
                        {
                            id: 'p-1',
                            voyage_id: 'v1',
                            name: 'Ada',
                            booking_id: 'b-1',
                            notes: null,
                        },
                    ],
                    voyageBoatPivotIds: [],
                    voyageGuidePivotIds: [],
                },
            ],
            bookings: [],
        } as never, NOW_MS);

        expect(mapped.voyage?.status).toBe('underway');
        expect(mapped.peopleOnBoard).toHaveLength(1);
        expect(mapped.peopleOnBoard[0]?.name).toBe('Ada');
    });

    it.each([
        ['of the product before the departure is prepared', [], 45],
        ['of the departure, on another route', [{ id: 'v1', trip_id: 'trip-1', water_route_id: 'route-2' }], 100],
    ])('gives the time on the water %s', async (_case, voyages, expected) => {
        const row = await loadTripCardRow({
            voyages,
            passengers: [],
            bookings: [],
            booking_tickets: [],
            water_routes: [
                { id: 'route-1', name: 'Loop', duration_minutes: 60, preparation_minutes: 15 },
                { id: 'route-2', name: 'Long loop', duration_minutes: 120, preparation_minutes: 20 },
            ],
        });

        expect(mapControlPanelTripCardRow(row, NOW_MS).timeOnWaterMinutes).toBe(expected);
    });

    it('mapControlPanelTripCardRow handles a trip without a voyage', () => {
        const mapped = mapControlPanelTripCardRow({
            id: 'trip-1',
            program_id: 'prog-1',
            voyages: [],
            bookings: [],
        } as never, NOW_MS);

        expect(mapped.voyage).toBeNull();
        expect(mapped.peopleOnBoard).toEqual([]);
        expect(mapped.initialBoatIds).toEqual([]);
        expect(mapped.initialGuideIds).toEqual([]);
    });

    it('mapControlPanelTripCardRow maps included booking tickets with email fallback', () => {
        const mapped = mapControlPanelTripCardRow({
            id: '01kswq5ryy30ymzwwrmt7hzwfj',
            program_id: 'prog-1',
            voyages: [],
            bookings: bookingsOf([
                {
                    id: 'bt-1',
                    booking_id: 'b-1',
                    ticket_type_id: null,
                    name: 'Ada',
                    email: 'ada@example.com',
                },
                {
                    id: 'bt-2',
                    booking_id: 'b-2',
                    ticket_type_id: null,
                    name: '',
                    email: 'bob@example.com',
                },
            ]),
        } as never, NOW_MS);

        expect(mapped.seats.held).toBe(2);
        expect(mapped.pendingTickets).toEqual([
            { id: 'bt-1', name: 'Ada', booking_id: 'b-1', ticket_type_id: null, attendance_confirmed: false, awaiting_confirmation: false },
            { id: 'bt-2', name: 'bob@example.com', booking_id: 'b-2', ticket_type_id: null, attendance_confirmed: false, awaiting_confirmation: false },
        ]);
    });

    it('mapControlPanelTripCardRow derives pending tickets from passengers', () => {
        const mapped = mapControlPanelTripCardRow({
            id: 'trip-1',
            program_id: 'prog-1',
            voyages: [{
                id: 'v1',
                program_id: 'prog-1',
                user_id: null,
                trip_id: 'trip-1',
                water_route_id: 'wr-1',
                scheduled_departure_at: null,
                started_at: null,
                arrived_at: null,
                status: 'ready',
                passengers: [{ id: 'p1', name: 'Ada', booking_id: 'b1', booking_ticket_id: 'bt-1' }],
                voyageBoatPivotIds: [],
                voyageGuidePivotIds: [],
            }],
            bookings: bookingsOf([
                {
                    id: 'bt-1',
                    booking_id: 'b1',
                    ticket_type_id: null,
                    name: 'Ada',
                    email: null,
                },
                {
                    id: 'bt-2',
                    booking_id: 'b2',
                    ticket_type_id: null,
                    name: 'Bob',
                    email: null,
                },
            ]),
        } as never, NOW_MS);

        expect(mapped.pendingTickets).toEqual([
            { id: 'bt-2', name: 'Bob', booking_id: 'b2', ticket_type_id: null, attendance_confirmed: false, awaiting_confirmation: false },
        ]);
    });

    it('mapControlPanelTripCardRow includes soft-deleted bookings on cancelled trips', () => {
        const mapped = mapControlPanelTripCardRow({
            id: 'trip-1',
            program_id: 'prog-1',
            voyages: [{
                id: 'v1',
                status: 'cancelled',
                passengers: [],
                voyageBoatPivotIds: [],
                voyageGuidePivotIds: [],
            }],
            bookings: bookingsOf([
                {
                    id: 'bt-1',
                    booking_id: 'b1',
                    name: 'Ada',
                    email: null,
                    booking_deleted_at: '2026-07-03T12:00:00.000Z',
                },
            ]),
        } as never, NOW_MS);

        expect(mapped.seats.held).toBe(1);
        expect(mapped.seats.awaited).toBe(0);
        expect(mapped.pendingTickets).toEqual([
            { id: 'bt-1', name: 'Ada', booking_id: 'b1', ticket_type_id: null, attendance_confirmed: false, awaiting_confirmation: false },
        ]);
    });

    it('mapControlPanelTripCardRow keeps whoever boarded with a soft-deleted booking, without its other tickets', () => {
        const mapped = mapControlPanelTripCardRow({
            id: 'trip-1',
            program_id: 'prog-1',
            voyages: [{
                id: 'v1',
                status: 'underway',
                passengers: [
                    {
                        id: 'p1',
                        voyage_id: 'v1',
                        name: 'Ada',
                        booking_id: 'b1',
                        notes: null,
                    },
                    {
                        id: 'p2',
                        voyage_id: 'v1',
                        name: 'Bob',
                        booking_id: 'b2',
                        notes: null,
                    },
                ],
                voyageBoatPivotIds: [],
                voyageGuidePivotIds: [],
            }],
            bookings: bookingsOf([
                {
                    id: 'bt-1',
                    booking_id: 'b1',
                    ticket_type_id: 'adult',
                    name: 'Ada',
                    email: null,
                    booking_deleted_at: '2026-07-03T12:00:00.000Z',
                },
                {
                    id: 'bt-1b',
                    booking_id: 'b1',
                    name: 'Ada',
                    email: null,
                    booking_deleted_at: '2026-07-03T12:00:00.000Z',
                },
                {
                    id: 'bt-2',
                    booking_id: 'b2',
                    name: 'Bob',
                    email: null,
                    booking_deleted_at: null,
                },
            ]),
        } as never, NOW_MS);

        expect(mapped.peopleOnBoard.map(({ name }) => name)).toEqual(['Ada', 'Bob']);
        expect(mapped.pendingTickets).toEqual([]);
        expect(mapped.ticketTypeIdsByTicketId['bt-1']).toBe('adult');
        expect(mapped.seats.shown).toBe(2);
    });

    it('mapControlPanelTripCardRow includes passengers from soft-deleted bookings on cancelled trips', () => {
        const mapped = mapControlPanelTripCardRow({
            id: 'trip-1',
            program_id: 'prog-1',
            voyages: [{
                id: 'v1',
                status: 'cancelled',
                passengers: [
                    {
                        id: 'p1',
                        voyage_id: 'v1',
                        name: 'Ada',
                        booking_id: 'b1',
                        notes: null,
                    },
                ],
                voyageBoatPivotIds: [],
                voyageGuidePivotIds: [],
            }],
            bookings: bookingsOf([
                {
                    id: 'bt-1',
                    booking_id: 'b1',
                    name: 'Ada',
                    email: null,
                    booking_deleted_at: '2026-07-03T12:00:00.000Z',
                },
            ]),
        } as never, NOW_MS);

        expect(mapped.peopleOnBoard).toHaveLength(1);
        expect(mapped.seats.held).toBe(1);
        expect(mapped.seats.awaited).toBe(0);
    });

    it('counts everyone who had boarded a cancelled trip once, with or without a booking', async () => {
        const row = await loadTripCardRow({
            voyages: [{ id: 'v1', trip_id: 'trip-1', status: 'cancelled' }],
            bookings: [{ id: 'b1', trip_id: 'trip-1', deleted_at: '2026-07-04T15:50:00Z' }],
            booking_tickets: [
                { id: 'bt-1', booking_id: 'b1', name: 'Ada' },
                { id: 'bt-2', booking_id: 'b1', name: 'Bob' },
            ],
            passengers: [
                { id: 'p1', voyage_id: 'v1', name: 'Ada', booking_id: 'b1', booking_ticket_id: 'bt-1' },
                { id: 'p2', voyage_id: 'v1', name: 'Walk-in', booking_id: null, booking_ticket_id: null },
            ],
        });

        expect(seatsByTripId([row], NOW_MS).get('trip-1')?.held).toBe(3);
    });

    it('mapControlPanelTripCardRow excludes soft-deleted bookings on active trips', () => {
        const mapped = mapControlPanelTripCardRow({
            id: 'trip-1',
            program_id: 'prog-1',
            voyages: [{
                id: 'v1',
                status: 'ready',
                passengers: [],
                voyageBoatPivotIds: [],
                voyageGuidePivotIds: [],
            }],
            bookings: bookingsOf([
                {
                    id: 'bt-1',
                    booking_id: 'b1',
                    name: 'Ada',
                    email: null,
                    booking_deleted_at: '2026-07-03T12:00:00.000Z',
                },
                {
                    id: 'bt-2',
                    booking_id: 'b2',
                    name: 'Bob',
                    email: null,
                    booking_deleted_at: null,
                },
            ]),
        } as never, NOW_MS);

        expect(mapped.seats.held).toBe(1);
        expect(mapped.pendingTickets).toEqual([
            { id: 'bt-2', name: 'Bob', booking_id: 'b2', ticket_type_id: null, attendance_confirmed: false, awaiting_confirmation: false },
        ]);
    });

    it('mapControlPanelTripCardRow frees released seats until their guest is readmitted', () => {
        const ticket = (id: string, releasedAt: string | null) => ({
            id,
            booking_id: 'b1',
            name: id,
            booking_deleted_at: null,
            released_at: releasedAt,
        });
        const row = {
            id: 'trip-1',
            program_id: 'prog-1',
            voyages: [],
            bookings: bookingsOf([
                ticket('bt-1', null),
                ticket('bt-2', '2026-07-04T15:55:00Z'),
                ticket('bt-3', '2026-07-04T15:55:00Z'),
            ]),
        };

        const beforeBoarding = mapControlPanelTripCardRow(row as never, NOW_MS);
        expect(beforeBoarding.seats.shown).toBe(1);
        expect(beforeBoarding.seats.awaited).toBe(1);
        expect(beforeBoarding.releasedTickets.map(({ id }) => id)).toEqual([
            'bt-2',
            'bt-3',
        ]);

        const readmitted = mapControlPanelTripCardRow({
            ...row,
            voyages: [{
                id: 'v1',
                status: 'ready',
                passengers: [{ id: 'p1', name: 'bt-2', booking_id: 'b1', booking_ticket_id: 'bt-2' }],
                voyageBoatPivotIds: [],
                voyageGuidePivotIds: [],
            }],
        } as never, NOW_MS);
        expect(readmitted.seats.shown).toBe(2);
        expect(readmitted.releasedTickets.map(({ id }) => id)).toEqual(['bt-3']);
    });

    it('buildControlPanelTripCardsQuery loads every ticket of a booking and who has boarded', async () => {
        const row = await loadTripCardRow({
            voyages: [{ id: 'v1', trip_id: 'trip-1', status: 'underway' }],
            passengers: [{ id: 'p1', voyage_id: 'v1', booking_id: 'b1', booking_ticket_id: 'bt-1' }],
            bookings: [
                {
                    id: 'b1',
                    trip_id: 'trip-1',
                    deleted_at: null,
                    attendance_confirmed_at: '2026-07-04T09:00:00Z',
                },
            ],
            booking_tickets: [
                { id: 'bt-1', booking_id: 'b1', name: 'Ada' },
                { id: 'bt-2', booking_id: 'b1', name: 'Bob' },
                { id: 'bt-3', booking_id: 'b1', name: 'Eve', released_at: '2026-07-04T15:55:00Z' },
            ],
        });

        const mapped = mapControlPanelTripCardRow(row, NOW_MS);
        expect(mapped.seats.held).toBe(2);
        expect(mapped.pendingTickets).toMatchObject([
            { id: 'bt-2', attendance_confirmed: true },
        ]);
    });

    // Else TanStack DB crosses every row of the nested query with every trip: 5000 bookings took all the memory.
    it('links each nested query to its parent by the rows that it starts from', () => {
        const query = new Query() as never;
        const collections = Object.fromEntries(Object.keys(allCollections).map((name) => [name, localCollection()]));
        const built = buildControlPanelTripCardsQuery(query, collections as never, 'prog-1', { tripIds: [] }) as unknown as { _getQuery(): IR.QueryIR };

        const links = includesOf(built._getQuery()).map(({ query: { from }, childCorrelationField }) => ({
            startsFrom: (from as IR.CollectionRef).alias,
            linkedBy: childCorrelationField.path[0],
        }));

        expect(links.map(({ linkedBy }) => linkedBy)).toEqual(links.map(({ startsFrom }) => startsFrom));
        expect(links.map(({ startsFrom }) => startsFrom).sort()).toEqual(['booking', 'passenger', 'ticket', 'voyage', 'voyageBoat', 'voyageGuide']);
    });

    it.each<[string, TripScope, string[]]>([
        ['between two instants, the last one left out', { from: '2026-07-04T04:00:00Z', to: '2026-07-05T04:00:00Z' }, ['first', 'last']],
        ['of these ids', { tripIds: ['before', 'last', 'elsewhere', 'gone'] }, ['before', 'last']],
        ['of no id', { tripIds: [] }, []],
    ])('reads the trips %s', async (_scope, scope, expected) => {
        const trip = (id: string, departureAt: string | null, program_id = 'prog-1') => ({
            id,
            program_id,
            product_id: 'product-1',
            scheduled_departure_at: departureAt === null ? null : new Date(departureAt),
        });
        const collections = Object.fromEntries(Object.keys(allCollections).map((name) => [name, localCollection<Row>()]));
        collections.products = localCollection<Row>([{ id: 'product-1' }]);
        collections.trips = localCollection<Row>([
            trip('after', '2026-07-05T04:00:00Z'),
            trip('last', '2026-07-05T03:59:59Z'),
            trip('first', '2026-07-04T04:00:00Z'),
            trip('before', '2026-07-04T03:59:59Z'),
            trip('unplanned', null),
            trip('elsewhere', '2026-07-04T16:00:00Z', 'prog-2'),
        ]);
        const cards = createLiveQueryCollection((qb) => buildControlPanelTripCardsQuery(qb, collections as never, 'prog-1', scope));
        await cards.preload();

        expect(cards.toArray.map(({ id }) => id)).toEqual(expected);
    });

    it('lists the tickets in the order in which they were created, those of a booking together', async () => {
        const row = await loadTripCardRow({
            voyages: [],
            passengers: [],
            bookings: [{ id: 'b1', trip_id: 'trip-1' }, { id: 'b2', trip_id: 'trip-1' }],
            booking_tickets: [
                { id: 'bt-4', booking_id: 'b2' },
                { id: 'bt-3', booking_id: 'b1' },
                { id: 'bt-2', booking_id: 'b1' },
                { id: 'bt-1', booking_id: 'b2' },
            ],
        });

        expect(mapControlPanelTripCardRow(row, NOW_MS).pendingTickets.map(({ id }) => id)).toEqual(['bt-1', 'bt-4', 'bt-2', 'bt-3']);
    });

    it.each([
        [['ready', 'underway'], 'v2'],
        [['cancelled', 'completed'], 'v2'],
        [['ready', 'ready'], 'v1'],
    ])('shows everyone when the trip has two departures (%j)', async (statuses, shownVoyageId) => {
        const row = await loadTripCardRow({
            voyages: statuses.map((status, index) => ({ id: `v${index + 1}`, trip_id: 'trip-1', status })),
            bookings: [],
            booking_tickets: [],
            passengers: [
                { id: 'p1', voyage_id: 'v1', name: 'Alex' },
                { id: 'p2', voyage_id: 'v2', name: 'Sam' },
            ],
        });

        const card = mapControlPanelTripCardRow(row, NOW_MS);

        expect(card.voyage?.id).toBe(shownVoyageId);
        expect(card.peopleOnBoard.map((passenger) => passenger.name).sort()).toEqual(['Alex', 'Sam']);
    });

    it.each([[['p1', 'p2']], [['p2', 'p1']]])('shows a guest boarded twice once, with the same name on every device (%j)', async (ids) => {
        const names: Record<string, string> = { p1: 'Marie Tremblay', p2: 'Marie Roy' };
        const row = await loadTripCardRow({
            voyages: [{ id: 'v1', trip_id: 'trip-1', status: 'underway' }],
            bookings: [{ id: 'b1', trip_id: 'trip-1' }],
            booking_tickets: [{ id: 't1', booking_id: 'b1' }],
            passengers: ids.map((id) => ({ id, voyage_id: 'v1', name: names[id], booking_id: 'b1', booking_ticket_id: 't1' })),
        });

        const card = mapControlPanelTripCardRow(row, NOW_MS);

        expect(card.peopleOnBoard.map(({ name }) => name)).toEqual(['Marie Tremblay']);
        expect(card.seats).toMatchObject({ aboard: 1, shown: 1, held: 1 });
    });

    // An absent guest keeps their seat after the departure, until staff give it away.
    it.each(['ready', 'underway'].flatMap((status) => seatOccupancy.cases.map((example) => ({ ...example, status }))))(
        'counts the same seats as the server, $status: $name',
        async ({ status, bookings, passengers, seats }) => {
            const row = await loadTripCardRow({
                voyages: ['v1', 'v2'].map((id) => ({ id, trip_id: 'trip-1', status })),
                bookings: bookings.map(({ id, tickets: _tickets, ...booking }) => ({
                    id,
                    trip_id: 'trip-1',
                    ...booking,
                })),
                booking_tickets: bookings.flatMap(({ id, tickets }) =>
                    tickets.map((ticket) => ({ booking_id: id, ...ticket })),
                ),
                passengers: passengers.map((passenger, index) => ({
                    id: `p${index}`,
                    voyage_id: 'v1',
                    ...passenger,
                })),
            });

            expect(seatsByTripId([row], Date.parse(seatOccupancy.now)).get('trip-1')?.held).toBe(seats);
        },
    );
});
