import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shallowRef } from 'vue';
import type { ControlPanelTripCardModel } from '../../composables/useControlPanelDayBoard';
import { useManifest } from '../../composables/useManifest';
import { cardSeats } from '../mocks/card-seats';
import { localCollection } from '../mocks/local-collection';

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
    getAppPowerSyncContext: () => mocks.context,
}));
vi.mock('../../powersync/write-together', async () => ({
    writeTogether: (await import('../mocks/write-together')).writeTogetherInMemory,
}));

type Row = Record<string, unknown>;

const TABLES = ['bookings', 'booking_tickets', 'voyages', 'check_ins', 'passengers'] as const;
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
    mocks.context = {
        powerSyncDbRef: shallowRef({}),
        collections: Object.fromEntries(TABLES.map((table) => [table, shallowRef(collections[table])])),
    };
    const column = (table: Table, name: string) => collections[table].toArray.map((row) => row[name]).sort();

    return { collections, writes, column };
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
        passengers: overrides.passengers ?? [],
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
        useManifest().board({ card, bookingId: tickets[0].booking_id, tickets });

    it('creates the departure, checks in, boards, then confirms the booking last', async () => {
        const held = ticketOf('alex', { awaiting_confirmation: true });
        const { collections, writes } = onDevice({
            bookings: [{ id: 'booking-1', confirmation_expires_at: '2026-07-10T18:00:00Z' }],
        });

        await board(cardWith([held, sam]), [held, sam]);

        expect([...new Set(writes)]).toEqual([
            'insert voyages',
            'insert check_ins',
            'insert passengers',
            'update bookings',
        ]);
        expect(collections.voyages.toArray).toMatchObject([
            { id: 'trip-1', trip_id: 'trip-1', program_id: 'program-1', water_route_id: 'route-1', status: 'ready' },
        ]);
        expect(collections.check_ins.toArray).toMatchObject([
            { id: 'booking-1', booking_id: 'booking-1', voyage_id: 'trip-1' },
        ]);
        expect(collections.passengers.toArray).toMatchObject(
            [
                { booking_ticket_id: 'alex', check_in_id: 'booking-1', voyage_id: 'trip-1' },
                { booking_ticket_id: 'sam', check_in_id: 'booking-1', voyage_id: 'trip-1' },
            ].map((row) => expect.objectContaining(row)),
        );
        expect(collections.bookings.get('booking-1')?.confirmation_expires_at).toBeNull();
        expect(notices()).toEqual([['positive', 'programsControl.checkInSuccess']]);
    });

    it('gives the departure the same id on two offline devices', async () => {
        const devices = [];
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

    it('adds nobody twice when a second try follows a failure halfway', async () => {
        const { collections, column } = onDevice();
        const { insert } = collections.passengers;
        vi.spyOn(collections.passengers, 'insert')
            .mockImplementationOnce(insert)
            .mockImplementationOnce(() => {
                throw new Error('Disk full');
            });

        await board(cardWith([alex, sam]));
        expect(column('passengers', 'booking_ticket_id')).toEqual(['alex']);

        await board(cardWith([sam], { passengers: collections.passengers.toArray }));

        expect(column('passengers', 'booking_ticket_id')).toEqual(['alex', 'sam']);
        expect([column('voyages', 'id'), column('check_ins', 'id')]).toEqual([['trip-1'], ['booking-1']]);
        expect(notices().map(([type]) => type)).toEqual(['negative', 'positive']);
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
        check_in_id: 'check-in-1',
        ...overrides,
    });

    function onManifest(passengers: Row[], status = 'ready') {
        const device = onDevice({
            voyages: [{ id: 'voyage-1', trip_id: 'trip-1', status }],
            passengers,
            check_ins: [
                { id: 'check-in-1', booking_id: 'booking-1', voyage_id: 'voyage-1' },
                { id: 'check-in-2', booking_id: 'booking-2', voyage_id: 'voyage-1' },
            ],
        });
        return {
            ...device,
            left: () => ({ passengers: device.column('passengers', 'id'), checkIns: device.column('check_ins', 'id') }),
        };
    }

    describe('one person', () => {
        const remove = (passengerId: string) => useManifest().remove({ passengerId });

        it('takes the check-in with the last guest of the booking', async () => {
            const device = onManifest([guest('p1'), guest('p2')]);

            await remove('p1');
            expect(device.left()).toEqual({ passengers: ['p2'], checkIns: ['check-in-1', 'check-in-2'] });

            await remove('p2');
            expect(device.left()).toEqual({ passengers: [], checkIns: ['check-in-2'] });
            expect(device.writes).toEqual(['delete passengers', 'delete passengers', 'delete check_ins']);
            expect(notices()).toEqual([
                ['positive', 'programsControl.checkInUndone'],
                ['positive', 'programsControl.checkInUndone'],
            ]);
        });

        it.each([
            { link: 'the booking only', passenger: { check_in_id: null } },
            { link: 'the check-in only', passenger: { booking_id: null } },
        ])('finds the check-in of a guest who has $link', async ({ passenger }) => {
            const device = onManifest([guest('p1', passenger)]);

            await remove('p1');

            expect(device.left()).toEqual({ passengers: [], checkIns: ['check-in-2'] });
        });

        it('keeps the check-in for a guest of the booking who does not name it', async () => {
            const device = onManifest([guest('p1'), guest('p2', { check_in_id: null })]);

            await remove('p1');

            expect(device.left().checkIns).toEqual(['check-in-1', 'check-in-2']);
        });

        it('takes only the person when they have no booking', async () => {
            const walkIn = { booking_id: null, check_in_id: null };
            const device = onManifest([guest('p1', walkIn), guest('p2', walkIn)]);

            await remove('p1');

            expect(device.left()).toEqual({ passengers: ['p2'], checkIns: ['check-in-1', 'check-in-2'] });
            expect(notices()).toEqual([['positive', 'programsControl.passengerRemoved']]);
        });

        it('takes off a guest with a booking from a boat on the water: they count as absent', async () => {
            const device = onManifest([guest('p1')], 'underway');

            await remove('p1');

            expect(device.left()).toEqual({ passengers: [], checkIns: ['check-in-2'] });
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
        const other = guest('p3', { booking_id: 'booking-2', check_in_id: 'check-in-2' });

        it('takes all its guests and its check-in, even when no guest names it', async () => {
            const device = onManifest([guest('p1', { check_in_id: null }), guest('p2', { check_in_id: null }), other]);

            await remove();

            expect(device.left()).toEqual({ passengers: ['p3'], checkIns: ['check-in-2'] });
            expect(device.writes).toEqual(['delete passengers', 'delete passengers', 'delete check_ins']);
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
        await useManifest().releaseSeats({ card, ticketIds: ['alex', 'sam'] });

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
    async function sell(input: { boards: boolean; voyage?: Row; trip?: Row; isTripGone?: boolean }) {
        const device = onDevice({ voyages: input.voyage ? [input.voyage] : [] });
        await useManifest().sellWalkIn({
            card: input.isTripGone ? null : cardWith([], { trip: input.trip }),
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

    it('boards every ticket of the sale on a trip without a departure, with one notice', async () => {
        const { collections, column, writes } = await sell({ boards: true });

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
            'insert check_ins',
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

    it('says that the sale exists when the boarding fails', async () => {
        const { column } = await sell({ boards: true, trip: { water_route_id: null } });

        expect(column('booking_tickets', 'id')).toHaveLength(3);
        expect(column('passengers', 'id')).toEqual([]);
        expect(notices()).toEqual([
            ['negative', 'programsControl.walkInNotCheckedIn: programsControl.missingWaterRoute'],
        ]);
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
