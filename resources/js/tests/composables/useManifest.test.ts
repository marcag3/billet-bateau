import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import type { ControlPanelTripCardModel } from '../../composables/useControlPanelDayBoard';
import { useManifest } from '../../composables/useManifest';
import { useTripCardLoader } from '../../composables/useTripCardRows';
import { cardSeats } from '../mocks/card-seats';
import { saveAction } from '../mocks/in-memory-transactor';
import { localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown>, notify: vi.fn() }));

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({
        t: (key: string, named?: { reason?: string; count?: number }) =>
            named ? `${key}: ${named.reason ?? named.count}` : key,
    }),
}));
vi.mock('quasar', () => ({ useQuasar: () => ({ notify: mocks.notify }) }));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext(mocks.context),
}));

type Row = Record<string, unknown>;

const TABLES = [
    'bookings', 'booking_tickets', 'voyages', 'passengers', 'trips', 'products', 'boat_types',
    'water_routes', 'voyage_boat', 'voyage_guide',
] as const;
type Table = (typeof TABLES)[number];

/** A device with these rows, and the writes it makes, in order. */
function onDevice(rows: Partial<Record<Table, Row[]>> = {}) {
    const collections = Object.fromEntries(
        TABLES.map((table) => [table, localCollection<Row>(rows[table] ?? [])]),
    ) as Record<Table, ReturnType<typeof localCollection<Row>>>;
    const writes: string[] = [];
    for (const table of TABLES) {
        collections[table].subscribeChanges(
            (changes) => {
                writes.push(...changes.map(({ type }) => `${type} ${table}`));
            },
            { includeInitialState: true },
        );
    }
    writes.length = 0;
    // What the local database holds, that the lists of this tab may not have yet.
    const held: Partial<Record<string, Row[]>> = {};
    mocks.context = {
        collections: Object.fromEntries(TABLES.map((table) => [table, shallowRef(collections[table])])),
        powerSyncDbRef: shallowRef({ getAll: async (sql: string) => held[/FROM (\w+)/.exec(sql)?.[1] ?? ''] ?? [] }),
    };
    const column = (table: Table, name: string) => collections[table].toArray.map((row) => row[name]).sort();

    return { collections, writes, column, held };
}

const ticketOf = (id: string, overrides: Row = {}) => ({
    id,
    name: id,
    booking_id: 'booking-1',
    ticket_type_id: null,
    ...overrides,
});

/** Card of a trip of 5 seats, where these tickets are still expected. */
function cardWith(
    tickets: ReturnType<typeof ticketOf>[],
    overrides: { trip?: Row; voyage?: Row; passengers?: Row[] } = {},
) {
    return {
        trip: {
            id: 'trip-1',
            program_id: 'program-1',
            water_route_id: 'route-1',
            capacity: 5,
            scheduled_departure_at: '2026-06-15T18:00:00Z',
            ...overrides.trip,
        },
        voyage: overrides.voyage ?? null,
        peopleOnBoard: overrides.passengers ?? [],
        ...cardSeats({
            capacity: (overrides.trip?.capacity as number | undefined) ?? 5,
            status: overrides.voyage?.status as string | undefined,
            passengers: overrides.passengers,
            pending: tickets,
        }),
    } as unknown as ControlPanelTripCardModel;
}

const [alex, sam] = [ticketOf('alex'), ticketOf('sam')];

const notices = () => mocks.notify.mock.calls.map(([{ type, message }]) => [type, message]);

beforeEach(() => mocks.notify.mockReset());

describe('boarding', () => {
    const board = (card: ControlPanelTripCardModel | null, tickets = [alex, sam]) =>
        useManifest().board({ currentCard: async () => card, bookingId: tickets[0].booking_id, tickets });

    it('creates the departure, boards, then confirms the booking last', async () => {
        const held = ticketOf('alex', { awaiting_confirmation: true });
        const { collections, writes } = onDevice({
            bookings: [{ id: 'booking-1', confirmation_expires_at: '2026-07-10T18:00:00Z' }],
        });

        await board(cardWith([held, sam]), [held, sam]);

        expect([...new Set(writes)]).toEqual([
            'insert voyages',
            'insert passengers',
            'update bookings',
        ]);
        expect(collections.voyages.toArray).toMatchObject([
            { id: 'trip-1', trip_id: 'trip-1', program_id: 'program-1', water_route_id: 'route-1', status: 'ready' },
        ]);
        // The ids made in the same millisecond have no order, and the rows follow their ids.
        const passengers = collections.passengers.toArray.sort((a, b) =>
            String(a.booking_ticket_id).localeCompare(String(b.booking_ticket_id)),
        );
        expect(passengers).toMatchObject(
            [
                { booking_ticket_id: 'alex', booking_id: 'booking-1', voyage_id: 'trip-1' },
                { booking_ticket_id: 'sam', booking_id: 'booking-1', voyage_id: 'trip-1' },
            ].map((row) => expect.objectContaining(row)),
        );
        expect(collections.bookings.get('booking-1')?.confirmation_expires_at).toBeNull();
        expect(notices()).toEqual([['positive', 'programsControl.checkInSuccess']]);
    });

    it('gives the departure the same id on two offline devices', async () => {
        const devices: unknown[][] = [];
        for (const ticket of [ticketOf('alex'), ticketOf('kim', { booking_id: 'booking-2' })]) {
            const { column } = onDevice();
            await board(cardWith([ticket]), [ticket]);
            devices.push([column('voyages', 'id'), column('passengers', 'voyage_id')]);
        }

        expect(devices).toEqual([
            [['trip-1'], ['trip-1']],
            [['trip-1'], ['trip-1']],
        ]);
    });

    it('boards on the departure another device created meanwhile', async () => {
        const { column } = onDevice({ voyages: [{ id: 'voyage-1', trip_id: 'trip-1', status: 'ready' }] });

        await board(cardWith([alex]), [alex]);

        expect(column('voyages', 'id')).toEqual(['voyage-1']);
        expect(column('passengers', 'voyage_id')).toEqual(['voyage-1']);
    });

    it('boards on a departure with a route of its own when the product has none', async () => {
        const { column } = onDevice({
            voyages: [{ id: 'voyage-1', trip_id: 'trip-1', status: 'ready', water_route_id: 'route-2' }],
        });

        await board(cardWith([alex], { trip: { water_route_id: null } }), [alex]);

        expect(notices()).toEqual([['positive', 'programsControl.checkInSuccess']]);
        expect(column('passengers', 'voyage_id')).toEqual(['voyage-1']);
        expect(column('voyages', 'water_route_id')).toEqual(['route-2']);
    });

    it('creates a departure of its own when the id is taken by one moved to another trip', async () => {
        const { column } = onDevice({ voyages: [{ id: 'trip-1', trip_id: 'trip-2', status: 'ready' }] });

        await board(cardWith([alex]), [alex]);

        expect(column('voyages', 'id')).toHaveLength(2);
        expect(column('passengers', 'voyage_id')).not.toContain('trip-1');
    });

    it.each(['completed', 'cancelled'])('boards nobody once the departure is %s', async (status) => {
        const { writes } = onDevice({ voyages: [{ id: 'voyage-1', trip_id: 'trip-1', status }] });

        await board(cardWith([alex], { voyage: { id: 'voyage-1', status } }), [alex]);

        expect(writes).toEqual([]);
        expect(notices()).toEqual([['negative', 'programsControl.departureFinished']]);
    });

    it.each([
        ['route', 'missingWaterRoute', { water_route_id: null }],
        ['program', 'missingProgram', { program_id: null }],
    ])('writes nothing for a trip without a %s', async (_what, reason, trip) => {
        const { writes } = onDevice();

        await board(cardWith([alex], { trip }), [alex]);

        expect(writes).toEqual([]);
        expect(notices()).toEqual([['negative', `programsControl.${reason}`]]);
    });

    it.each([
        ['at the second guest', ({ passengers }: ReturnType<typeof onDevice>['collections']) => {
            const { insert } = passengers;
            vi.spyOn(passengers, 'insert')
                .mockImplementationOnce(insert)
                .mockImplementationOnce(() => {
                    throw new Error('Disk full');
                });
        }],
        ['once everyone was shown on board', () => void saveAction.mockRejectedValueOnce(new Error('Disk full'))],
    ])('leaves nothing of a group on the device when it stops %s, and a second try boards everyone', async (_when, stop) => {
        const { collections, column } = onDevice();
        stop(collections);

        await board(cardWith([alex, sam]));
        expect(column('passengers', 'id')).toEqual([]);
        expect(column('voyages', 'id')).toEqual([]);

        await board(cardWith([alex, sam]));

        expect(column('passengers', 'booking_ticket_id')).toEqual(['alex', 'sam']);
        expect(column('voyages', 'id')).toEqual(['trip-1']);
        expect(notices().map(([type]) => type)).toEqual(['negative', 'positive']);
    });

    describe('when another tab has just created the departure, and this one does not know it yet', () => {
        /** The database refuses the same departure twice, then the row of the other tab arrives. */
        function createElsewhere(voyages: ReturnType<typeof onDevice>['collections']['voyages'], status: string): void {
            saveAction.mockImplementationOnce(async () => {
                void vi
                    .waitFor(() => expect(voyages.has('trip-1')).toBe(false))
                    .then(() => voyages.insert({ id: 'trip-1', trip_id: 'trip-1', status }));
                throw new Error('UNIQUE constraint failed: ps_data__voyages.id');
            });
        }

        it('boards on that departure, once', async () => {
            const { collections, column } = onDevice();
            createElsewhere(collections.voyages, 'ready');

            await board(cardWith([alex, sam]));

            expect(column('voyages', 'id')).toEqual(['trip-1']);
            expect(column('passengers', 'booking_ticket_id')).toEqual(['alex', 'sam']);
            expect(column('passengers', 'voyage_id')).toEqual(['trip-1', 'trip-1']);
            expect(notices()).toEqual([['positive', 'programsControl.checkInSuccess']]);
        });

        it('waits for the passengers of that departure too, and says that the guest is already on board', async () => {
            const { collections, column, held } = onDevice();
            const passenger = { id: 'other-alex', voyage_id: 'trip-1', name: 'alex', booking_id: 'booking-1', booking_ticket_id: 'alex' };
            held.passengers = [passenger];
            createElsewhere(collections.voyages, 'ready');
            // Each list of a tab follows the database in its own time.
            const arrival = vi.waitFor(() => expect(collections.voyages.has('trip-1')).toBe(true)).then(async () => {
                const hasDepartureSince = performance.now();
                await vi.waitFor(() => expect(performance.now() - hasDepartureSince).toBeGreaterThan(200));
                collections.passengers.insert(passenger);
            });

            await board(cardWith([alex]), [alex]);
            await arrival;

            expect(column('passengers', 'id')).toEqual(['other-alex']);
            expect(notices()).toEqual([['negative', 'programsControl.checkInAlreadyOnBoard']]);
        });

        it('boards nobody when the other tab cancelled the trip', async () => {
            const { collections, column } = onDevice();
            createElsewhere(collections.voyages, 'cancelled');

            await board(cardWith([alex]), [alex]);

            expect(column('passengers', 'id')).toEqual([]);
            expect(notices()).toEqual([['negative', 'programsControl.departureFinished']]);
        });
    });

    describe('when another device changed the list meanwhile', () => {
        const passengerOf = (ticketId: string) => ({
            id: `other-${ticketId}`,
            voyage_id: 'trip-1',
            name: ticketId,
            booking_id: 'booking-1',
            booking_ticket_id: ticketId,
        });

        it('boards only the others when one is already on board, even on the last seats', async () => {
            const passengers = [passengerOf('alex')];
            const { column } = onDevice({ passengers });

            await board(cardWith([sam], { passengers, trip: { capacity: 2 } }));

            expect(column('passengers', 'booking_ticket_id')).toEqual(['alex', 'sam']);
        });

        it('boards everyone once when the button is pressed twice', async () => {
            const { column } = onDevice();

            await Promise.all([board(cardWith([alex, sam])), board(cardWith([alex, sam]))]);

            expect(column('passengers', 'booking_ticket_id')).toEqual(['alex', 'sam']);
        });

        it('says so when all of them are already on board', async () => {
            const passengers = [passengerOf('alex'), passengerOf('sam')];
            const { writes } = onDevice({ passengers });

            await board(cardWith([], { passengers }));

            expect(writes).toEqual([]);
            expect(notices()).toEqual([['negative', 'programsControl.checkInAlreadyOnBoard']]);
        });

        it('leaves out a ticket that is no longer on the list of the trip', async () => {
            const { column } = onDevice();

            await board(cardWith([sam]));

            expect(column('passengers', 'booking_ticket_id')).toEqual(['sam']);
        });

        it.each([
            ['the booking', cardWith([])],
            ['the trip', null],
        ])('says so when %s is gone', async (_what, card) => {
            const { writes } = onDevice();

            await board(card);

            expect(writes).toEqual([]);
            expect(notices()).toEqual([['negative', 'programsControl.checkInNoLongerListed']]);
        });

        it('says so when the trip is full', async () => {
            const { writes } = onDevice();
            const released = { ...cardWith([sam], { trip: { capacity: 1 } }) };
            released.releasedTickets = [alex];

            await board(released, [alex]);

            expect(writes).toEqual([]);
            expect(notices()).toEqual([['negative', 'programsControl.capacityFull']]);
        });
    });

    describe('on an overbooked trip', () => {
        const passengers = [{ id: 'p1', voyage_id: 'trip-1', name: 'kim', booking_id: 'booking-2', booking_ticket_id: 'kim' }];
        const boardOn = (capacity: number, tickets: ReturnType<typeof ticketOf>[]) => {
            const device = onDevice({ passengers });
            return board(cardWith([alex, sam], { passengers, trip: { capacity } }), tickets).then(() => device);
        };

        it('boards an expected guest while a seat of the boat is empty', async () => {
            const { column } = await boardOn(2, [alex]);

            expect(column('passengers', 'booking_ticket_id')).toEqual(['alex', 'kim']);
        });

        it.each([
            ['a group of which only a part fits', 2, [alex, sam], 'notEnoughSeats'],
            ['anyone once the boat is full', 1, [alex], 'capacityFull'],
        ])('refuses %s', async (_what, capacity, tickets, reason) => {
            const { writes } = await boardOn(capacity, tickets);

            expect(writes).toEqual([]);
            expect(notices()).toEqual([['negative', `programsControl.${reason}`]]);
        });
    });
});

describe('taking off the manifest', () => {
    const guest = (id: string, overrides: Row = {}): Row => ({
        id,
        voyage_id: 'voyage-1',
        booking_id: 'booking-1',
        ...overrides,
    });

    function onManifest(passengers: Row[], status = 'ready') {
        const device = onDevice({
            voyages: [{ id: 'voyage-1', trip_id: 'trip-1', status }],
            passengers,
        });
        return { ...device, left: () => device.column('passengers', 'id') };
    }

    describe('one person', () => {
        /** @param booking_ticket_id Of the row when staff opened the question. */
        const remove = (id: string, booking_ticket_id: string | null = null) =>
            useManifest().remove({ passenger: { id, booking_ticket_id } });

        it('takes one guest of the booking at a time', async () => {
            const device = onManifest([guest('p1'), guest('p2')]);

            await remove('p1');
            expect(device.left()).toEqual(['p2']);

            await remove('p2');
            expect(device.left()).toEqual([]);
            expect(device.writes).toEqual(['delete passengers', 'delete passengers']);
            expect(notices()).toEqual([
                ['positive', 'programsControl.checkInUndone'],
                ['positive', 'programsControl.checkInUndone'],
            ]);
        });

        it('takes every boarding of a guest whom several devices boarded, on another departure of the trip too', async () => {
            const marie = { booking_ticket_id: 'marie' };
            const device = onManifest([
                guest('p1', { ...marie, voyage_id: 'voyage-2' }),
                guest('p2', { booking_ticket_id: 'luc' }),
                guest('p3', { ...marie, name: 'Marie Roy' }),
            ]);

            await remove('p3', 'marie');

            expect(device.left()).toEqual(['p2']);
            expect(notices()).toEqual([['positive', 'programsControl.checkInUndone']]);
        });

        it('takes off a guest still on board when another device took back the boarding that staff saw', async () => {
            const device = onManifest([
                guest('p2', { booking_ticket_id: 'marie' }),
                guest('p3', { booking_ticket_id: 'luc' }),
            ]);

            await remove('p1', 'marie');

            expect(device.left()).toEqual(['p3']);
            expect(notices()).toEqual([['positive', 'programsControl.checkInUndone']]);
        });

        it('takes off a guest whose booking moved to another trip meanwhile: their boarding lost its ticket', async () => {
            const device = onManifest([guest('p1', { booking_id: null, booking_ticket_id: null }), guest('p2')]);

            await remove('p1', 'marie');

            expect(device.left()).toEqual(['p2']);
            expect(notices()).toEqual([['positive', 'programsControl.passengerRemoved']]);
        });

        it('takes only the person when they have no booking', async () => {
            const walkIn = { booking_id: null };
            const device = onManifest([guest('p1', walkIn), guest('p2', walkIn)]);

            await remove('p1');

            expect(device.left()).toEqual(['p2']);
            expect(notices()).toEqual([['positive', 'programsControl.passengerRemoved']]);
        });

        it('takes off a guest with a booking from a boat on the water: they count as absent', async () => {
            const device = onManifest([guest('p1')], 'underway');

            await remove('p1');

            expect(device.left()).toEqual([]);
        });

        it.each([
            { status: 'completed', booking_id: 'booking-1', reason: 'departureFinished' },
            { status: 'cancelled', booking_id: 'booking-1', reason: 'departureFinished' },
            { status: 'underway', booking_id: null, reason: 'departureAlreadyLeft' },
        ])('says why it takes nobody off once the departure is $status', async ({ status, booking_id, reason }) => {
            const device = onManifest([guest('p1', { booking_id })], status);

            await remove('p1');

            expect(device.writes).toEqual([]);
            expect(notices()).toEqual([['negative', `programsControl.${reason}`]]);
        });

        it('says that another device took them off meanwhile', async () => {
            const device = onManifest([]);

            await remove('p1');

            expect(device.writes).toEqual([]);
            expect(notices()).toEqual([['negative', 'programsControl.passengerAlreadyRemoved']]);
        });
    });

    describe('a whole booking', () => {
        const remove = () => useManifest().remove({ bookingId: 'booking-1' });
        const other = guest('p3', { booking_id: 'booking-2' });

        it('takes all its guests', async () => {
            const device = onManifest([guest('p1'), guest('p2'), other]);

            await remove();

            expect(device.left()).toEqual(['p3']);
            expect(device.writes).toEqual(['delete passengers', 'delete passengers']);
            expect(notices()).toEqual([['positive', 'programsControl.checkInUndone']]);
        });

        it('says that another device took them all off meanwhile', async () => {
            const device = onManifest([other]);

            await remove();

            expect(device.writes).toEqual([]);
            expect(notices()).toEqual([['negative', 'programsControl.checkInAlreadyUndone']]);
        });

        it.each([
            { status: 'completed', reason: 'undoBlockedByArrival' },
            { status: 'cancelled', reason: 'undoBlockedByCancellation' },
        ])('says why it takes nobody off once another device made the departure $status', async ({ status, reason }) => {
            const device = onManifest([guest('p1'), guest('p2'), other], status);

            await remove();

            expect(device.writes).toEqual([]);
            expect(notices()).toEqual([['negative', `programsControlAdmin.${reason}`]]);
        });
    });
});

describe('giving seats away', () => {
    beforeEach(() => vi.useFakeTimers({ now: new Date('2026-06-15T17:58:00Z') }));
    afterEach(() => vi.useRealTimers());

    const pending = (id: string) => ({ ...ticketOf(id), released_at: null });

    async function release(card: ControlPanelTripCardModel | null, status = 'ready') {
        const { collections, writes } = onDevice({
            booking_tickets: [pending('alex'), pending('sam')],
            voyages: [{ id: 'voyage-1', trip_id: 'trip-1', status }],
        });
        await useManifest().releaseSeats({ currentCard: async () => card, ticketIds: ['alex', 'sam'] });

        return {
            writes,
            released: collections.booking_tickets.toArray.flatMap(({ id, released_at }) => (released_at ? [id] : [])),
        };
    }

    it('dates the release of each ticket', async () => {
        const { released, writes } = await release(cardWith([alex, sam]));

        expect(released.sort()).toEqual(['alex', 'sam']);
        expect([...new Set(writes)]).toEqual(['update booking_tickets']);
        expect(notices()).toEqual([['positive', 'programsControl.seatsReleased: 2']]);
    });

    it.each([
        { change: 'the trip left', status: 'underway', trip: {}, reason: 'departureAlreadyLeft' },
        {
            change: 'the trip leaves later',
            status: 'ready',
            trip: { scheduled_departure_at: '2026-06-15T19:00:00Z' },
            reason: 'releaseSeatsTooEarly',
        },
    ])('looks at the trip again once staff confirm: $change', async ({ status, trip, reason }) => {
        const { writes } = await release(cardWith([alex, sam], { trip }), status);

        expect(writes).toEqual([]);
        expect(notices()).toEqual([['negative', `programsControl.${reason}`]]);
    });

    it('keeps the seat of a guest who boarded or whose booking moved while staff chose', async () => {
        const { released } = await release(cardWith([sam]));

        expect(released).toEqual(['sam']);
        expect(notices()).toEqual([['positive', 'programsControl.seatsReleased: 1']]);
    });

    it.each([
        ['nobody is expected any more', cardWith([])],
        ['the trip is gone', null],
    ])('says so when %s', async (_what, card) => {
        const { writes } = await release(card);

        expect(writes).toEqual([]);
        expect(notices()).toEqual([['negative', 'programsControl.releaseSeatsNobodyLeft']]);
    });
});

describe('selling without a booking', () => {
    async function sell(input: { boards: boolean; voyage?: Row; trip?: Row; isTripGone?: boolean; isDiskFull?: boolean }) {
        const device = onDevice({ voyages: input.voyage ? [input.voyage] : [] });
        if (input.isDiskFull) {
            vi.spyOn(device.collections.passengers, 'insert').mockImplementation(() => {
                throw new Error('Disk full');
            });
        }
        await useManifest().sellWalkIn({
            currentCard: async () => (input.isTripGone ? null : cardWith([], { trip: input.trip })),
            programId: 'program-1',
            ticketQuantities: { adult: 2, child: 1 },
            contactName: 'Sam',
            contactEmail: null,
            contactPhone: null,
            country: 'CA',
            customFieldMap: {},
            boards: input.boards,
        });

        return device;
    }

    it('saves the sale and its boarding as one action, with one notice', async () => {
        saveAction.mockClear();
        const { collections, column, writes } = await sell({ boards: true });

        expect(saveAction).toHaveBeenCalledOnce();

        expect(column('booking_tickets', 'id')).toHaveLength(3);
        expect(collections.voyages.toArray).toMatchObject([{ id: 'trip-1', status: 'ready' }]);
        expect(column('passengers', 'booking_ticket_id')).toEqual(column('booking_tickets', 'id'));
        expect(
            collections.passengers.toArray.every(({ name, voyage_id }) => name === 'Sam' && voyage_id === 'trip-1'),
        ).toBe(true);
        expect([...new Set(writes)]).toEqual([
            'insert bookings',
            'insert booking_tickets',
            'insert voyages',
            'insert passengers',
        ]);
        expect(notices()).toEqual([['positive', 'programsControl.walkInCheckedIn']]);
    });

    it('only saves the sale when asked to, even if the trip is boarding', async () => {
        const { column } = await sell({
            boards: false,
            voyage: { id: 'voyage-1', trip_id: 'trip-1', status: 'ready' },
        });

        expect(column('booking_tickets', 'id')).toHaveLength(3);
        expect(column('passengers', 'id')).toEqual([]);
        expect(notices()).toEqual([['positive', 'programsControl.walkInAdded']]);
    });

    it('sells nothing when nobody can board the trip', async () => {
        const { writes } = await sell({ boards: true, trip: { water_route_id: null } });

        expect(writes).toEqual([]);
        expect(notices()).toEqual([['negative', 'programsControl.missingWaterRoute']]);
    });

    it('sells nothing when the device cannot save the boarding', async () => {
        const { column } = await sell({ boards: true, isDiskFull: true });

        expect([...column('bookings', 'id'), ...column('booking_tickets', 'id'), ...column('voyages', 'id')]).toEqual([]);
        expect(notices()).toEqual([['negative', 'programsControl.errorGeneric']]);
    });

    it.each([true, false])('sells nothing when the last seats were taken meanwhile, boarding at once: %s', async (boards) => {
        const { writes } = await sell({ boards, trip: { capacity: 2 } });

        expect(writes).toEqual([]);
        expect(notices()).toEqual([['negative', 'programsControl.capacityFull']]);
    });

    it.each([
        { change: 'left', voyage: { id: 'voyage-1', trip_id: 'trip-1', status: 'underway' }, reason: 'walkInTripLeft' },
        { change: 'is cancelled', voyage: { id: 'voyage-1', trip_id: 'trip-1', status: 'cancelled' }, reason: 'walkInTripFinished' },
        { change: 'is gone', isTripGone: true, reason: 'walkInTripGone' },
    ])('sells nothing once the trip $change', async ({ reason, ...input }) => {
        const { writes } = await sell({ boards: true, ...input });

        expect(writes).toEqual([]);
        expect(notices()).toEqual([['negative', `programsControl.${reason}`]]);
    });
});

describe('several at the same time on this device', () => {
    afterEach(() => vi.useRealTimers());

    /** Trips of this many seats, where each guest has a booking of their own, read by the live query of the panel. */
    function onTrips(
        capacity: number,
        { guests, aboard = 0, status }: { guests: Row[]; aboard?: number; status?: string },
    ) {
        const names = guests.map(({ id }) => String(id));
        const device = onDevice({
            boat_types: [{ id: 'type-1', name: 'Rabaska' }],
            water_routes: [{ id: 'route-1', name: 'Boucle' }],
            products: [{ id: 'product-1', capacity, boat_type_id: 'type-1', water_route_id: 'route-1' }],
            trips: [
                { id: 'trip-1', program_id: 'program-1', product_id: 'product-1', scheduled_departure_at: '2026-06-15T18:00:00Z' },
            ],
            bookings: guests.map(({ id, booking_id }) => ({ id: booking_id ?? `of-${id}`, trip_id: 'trip-1' }))
                .filter(({ id }, index, all) => all.findIndex((other) => other.id === id) === index),
            booking_tickets: guests.map((guest) => ({ booking_id: `of-${guest.id}`, name: guest.id, ...guest })),
            voyages: status || aboard > 0 ? [{ id: 'trip-1', trip_id: 'trip-1', status: status ?? 'ready' }] : [],
            passengers: Array.from({ length: aboard }, (_, index) => ({
                id: `aboard-${index}`, voyage_id: 'trip-1', name: `aboard-${index}`, booking_id: null, booking_ticket_id: null,
            })),
        });
        const { loadCard } = useTripCardLoader(ref('program-1'));
        const currentCard = () => loadCard('trip-1');
        const { board, remove, releaseSeats, sellWalkIn } = useManifest();
        const bookingOf = (name: string) => String(guests[names.indexOf(name)].booking_id ?? `of-${name}`);

        return {
            ...device,
            board: (...chosen: string[]) =>
                board({
                    currentCard,
                    bookingId: bookingOf(chosen[0]),
                    tickets: chosen.map((name) => ticketOf(name, { booking_id: bookingOf(name) })),
                }),
            undo: (name: string) => remove({ bookingId: bookingOf(name) }),
            release: (...ticketIds: string[]) => releaseSeats({ currentCard, ticketIds }),
            sell: (contactName: string, boards: boolean) =>
                sellWalkIn({
                    currentCard, boards, contactName, programId: 'program-1', ticketQuantities: { adult: 1 },
                    contactEmail: null, contactPhone: null, country: 'CA', customFieldMap: {},
                }),
            /** Who boarded during the test. */
            boarded: () =>
                device.collections.passengers.toArray
                    .map(({ name }) => String(name))
                    .filter((name) => !name.startsWith('aboard-'))
                    .sort(),
        };
    }

    const SUCCESS = ['positive', 'programsControl.checkInSuccess'];
    const FULL = ['negative', 'programsControl.capacityFull'];
    const guest = (id: string, overrides: Row = {}): Row => ({ id, ...overrides });
    const releasedGuest = (id: string) => guest(id, { released_at: '2026-06-15T17:56:00Z' });

    it.each([
        ['expected on an overbooked trip', [guest('alex'), guest('kim')]],
        ['readmitted', [releasedGuest('alex'), releasedGuest('kim')]],
    ])('boards only the first of two guests %s when one seat is empty', async (_who, guests) => {
        const { board, boarded } = onTrips(3, { guests, aboard: 2 });

        await Promise.all([board('alex'), board('kim')]);

        expect(boarded()).toEqual(['alex']);
        expect(notices()).toEqual([SUCCESS, FULL]);
    });

    it('boards everyone who has a seat, on the one departure that the first of them creates', async () => {
        const names = ['alex', 'kim', 'lou', 'sam'];
        const { board, boarded, column } = onTrips(4, { guests: names.map((name) => guest(name)) });

        await Promise.all(names.map((name) => board(name)));

        expect(boarded()).toEqual(names);
        expect(column('voyages', 'id')).toEqual(['trip-1']);
        expect(notices()).toEqual(names.map(() => SUCCESS));
    });

    it('boards two guests of a booking one after the other', async () => {
        const guests = [guest('alex', { booking_id: 'booking-1' }), guest('sam', { booking_id: 'booking-1' })];
        const { board, boarded } = onTrips(2, { guests });

        await Promise.all([board('alex'), board('sam')]);

        expect(boarded()).toEqual(['alex', 'sam']);
        expect(notices()).toEqual([SUCCESS, SUCCESS]);
    });

    it('says that only a part of a group still fits after the first boarding', async () => {
        const group = ['kim', 'lou'].map((name) => guest(name, { booking_id: 'booking-1' }));
        const { board, boarded } = onTrips(4, { guests: [guest('alex'), ...group], aboard: 2 });

        await Promise.all([board('alex'), board('kim', 'lou')]);

        expect(boarded()).toEqual(['alex']);
        expect(notices()).toEqual([SUCCESS, ['negative', 'programsControl.notEnoughSeats']]);
    });

    it.each([
        { boards: true, message: 'walkInCheckedIn', aboard: ['Ana'] },
        { boards: false, message: 'walkInAdded', aboard: [] },
    ])('sells the last seat once, boarding at once: $boards', async ({ boards, message, aboard }) => {
        const { sell, boarded, column } = onTrips(3, { guests: [], aboard: 2 });

        await Promise.all([sell('Ana', boards), sell('Bob', boards)]);

        expect(column('booking_tickets', 'name')).toEqual(['Ana']);
        expect(boarded()).toEqual(aboard);
        expect(notices()).toEqual([['positive', `programsControl.${message}`], FULL]);
    });

    it('boards a guest in the seat given away just before', async () => {
        vi.useFakeTimers({ now: new Date('2026-06-15T17:58:00Z'), toFake: ['Date'] });
        const { release, board, boarded } = onTrips(1, { guests: [guest('alex'), releasedGuest('kim')] });

        await Promise.all([release('alex'), board('kim')]);

        expect(boarded()).toEqual(['kim']);
        expect(notices()).toEqual([['positive', 'programsControl.seatsReleased: 1'], SUCCESS]);
    });

    it('boards a guest in the seat of someone taken off just before', async () => {
        const { undo, board, boarded } = onTrips(1, { guests: [guest('alex'), guest('kim')] });
        await board('alex');

        await Promise.all([undo('alex'), board('kim')]);

        expect(boarded()).toEqual(['kim']);
        expect(notices()).toEqual([SUCCESS, ['positive', 'programsControl.checkInUndone'], SUCCESS]);
    });

    it('boards the next guest after a boarding that failed', async () => {
        const { board, boarded, collections } = onTrips(2, { guests: [guest('alex'), guest('kim')] });
        vi.spyOn(collections.passengers, 'insert').mockImplementationOnce(() => {
            throw new Error('Disk full');
        });

        await Promise.all([board('alex'), board('kim')]);

        expect(boarded()).toEqual(['kim']);
        expect(notices()).toEqual([['negative', 'programsControl.errorGeneric'], SUCCESS]);
    });

    it('boards the next guests in turn after 10 seconds when a write never ends', async () => {
        const { board, boarded } = onTrips(2, { guests: ['alex', 'kim', 'lou'].map((name) => guest(name)) });
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        saveAction.mockReturnValueOnce(new Promise(() => {}));

        void board('alex');
        const others = Promise.all([board('kim'), board('lou')]);
        await vi.advanceTimersByTimeAsync(9_000);
        expect(notices()).toEqual([]);
        await vi.advanceTimersByTimeAsync(1_000);
        await others;

        expect(boarded()).toEqual(['alex', 'kim']);
        expect(notices()).toEqual([SUCCESS, FULL]);
    });
});

describe('what the dialogs wait for', () => {
    const card = () => cardWith([sam]);
    const actions = {
        board: () => useManifest().board({ currentCard: async () => card(), bookingId: sam.booking_id, tickets: [sam] }),
        releaseSeats: () => useManifest().releaseSeats({ currentCard: async () => card(), ticketIds: ['sam'] }),
        sellWalkIn: () =>
            useManifest().sellWalkIn({
                currentCard: async () => card(), programId: 'program-1', ticketQuantities: { adult: 1 }, contactName: 'Sam',
                contactEmail: null, contactPhone: null, country: 'CA', customFieldMap: {}, boards: true,
            }),
    };

    beforeEach(() => vi.useFakeTimers({ now: new Date('2026-06-15T17:58:00Z'), toFake: ['Date'] }));
    afterEach(() => vi.useRealTimers());

    it.each(['board', 'releaseSeats', 'sellWalkIn'] as const)('says whether the device saved it: %s', async (action) => {
        onDevice({
            booking_tickets: [{ ...sam, released_at: null }],
            voyages: [{ id: 'trip-1', trip_id: 'trip-1', status: 'ready' }],
        });
        saveAction.mockRejectedValueOnce(new Error('disk full'));

        expect(await actions[action]()).toBe(false);
        expect(await actions[action]()).toBe(true);
        expect(notices().map(([type]) => type)).toEqual(['negative', 'positive']);
    });

    it.each([
        { what: 'everyone boarded meanwhile', action: 'board', data: { passengers: [{ id: 'p1', booking_ticket_id: 'sam' }] }, isOver: true },
        { what: 'the departure arrived', action: 'board', data: { voyages: [{ id: 'trip-1', trip_id: 'trip-1', status: 'completed' }] }, isOver: true },
        { what: 'the trip left', action: 'releaseSeats', data: { voyages: [{ id: 'trip-1', trip_id: 'trip-1', status: 'underway' }] }, isOver: true },
        // What staff typed can be of use for another trip.
        { what: 'the trip left', action: 'sellWalkIn', data: { voyages: [{ id: 'trip-1', trip_id: 'trip-1', status: 'underway' }] }, isOver: false },
    ] as const)('leaves nothing to answer once $what, except a sale: $action', async ({ action, data, isOver }) => {
        onDevice({ booking_tickets: [{ ...sam, released_at: null }], ...(data as unknown as Record<string, Row[]>) });

        expect(await actions[action]()).toBe(isOver);
        expect(notices().map(([type]) => type)).toEqual(['negative']);
    });

    it('leaves nothing to answer once nobody is left to release', async () => {
        onDevice({});
        const answer = useManifest().releaseSeats({ currentCard: async () => cardWith([]), ticketIds: ['sam'] });

        expect(await answer).toBe(true);
        expect(notices()).toEqual([['negative', 'programsControl.releaseSeatsNobodyLeft']]);
    });
});
