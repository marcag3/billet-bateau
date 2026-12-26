import { beforeEach, describe, expect, it, vi } from 'vitest';
import { shallowRef } from 'vue';
import { useControlPanelUndoCheckIn } from '../../composables/useControlPanelUndoCheckIn';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown>, notify: vi.fn() }));

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock('quasar', () => ({ useQuasar: () => ({ notify: mocks.notify }) }));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => mocks.context,
}));

type Row = Record<string, unknown>;

const guest = (id: string, overrides: Row = {}): Row => ({
    id,
    voyage_id: 'voyage-1',
    booking_id: 'booking-1',
    check_in_id: 'check-in-1',
    ...overrides,
});

function onDevice(passengers: Row[], status = 'ready') {
    const collections = {
        voyages: localCollection<Row>([{ id: 'voyage-1', status }]),
        passengers: localCollection<Row>(passengers),
        check_ins: localCollection<Row>([
            { id: 'check-in-1', booking_id: 'booking-1', voyage_id: 'voyage-1' },
            { id: 'check-in-2', booking_id: 'booking-2', voyage_id: 'voyage-1' },
        ]),
    };
    mocks.context = {
        refreshOutboxSnapshot: vi.fn(),
        collections: Object.fromEntries(
            Object.entries(collections).map(([name, collection]) => [name, shallowRef(collection)]),
        ),
    };
    const ids = (name: 'passengers' | 'check_ins') => collections[name].toArray.map((row) => row.id).sort();
    return { ...collections, left: () => ({ passengers: ids('passengers'), checkIns: ids('check_ins') }) };
}

describe('taking one person off the manifest', () => {
    beforeEach(() => mocks.notify.mockReset());

    const remove = (id: string) => useControlPanelUndoCheckIn().removePassenger(id);
    const notice = () => mocks.notify.mock.calls.map(([{ type, message }]) => [type, message]);

    it('takes the check-in with the last guest of the booking', async () => {
        const device = onDevice([guest('p1'), guest('p2')]);

        await remove('p1');
        expect(device.left()).toEqual({ passengers: ['p2'], checkIns: ['check-in-1', 'check-in-2'] });

        await remove('p2');
        expect(device.left()).toEqual({ passengers: [], checkIns: ['check-in-2'] });
        expect(notice()).toEqual([
            ['positive', 'programsControl.checkInUndone'],
            ['positive', 'programsControl.checkInUndone'],
        ]);
    });

    it.each([
        { link: 'the booking only', passenger: { check_in_id: null } },
        { link: 'the check-in only', passenger: { booking_id: null } },
    ])('finds the check-in of a guest who has $link', async ({ passenger }) => {
        const device = onDevice([guest('p1', passenger)]);

        await remove('p1');

        expect(device.left()).toEqual({ passengers: [], checkIns: ['check-in-2'] });
    });

    it('keeps the check-in for a guest of the booking who does not name it', async () => {
        const device = onDevice([guest('p1'), guest('p2', { check_in_id: null })]);

        await remove('p1');

        expect(device.left().checkIns).toEqual(['check-in-1', 'check-in-2']);
    });

    it('takes only the person when they have no booking', async () => {
        const walkIn = { booking_id: null, check_in_id: null };
        const device = onDevice([guest('p1', walkIn), guest('p2', walkIn)]);

        await remove('p1');

        expect(device.left()).toEqual({ passengers: ['p2'], checkIns: ['check-in-1', 'check-in-2'] });
        expect(notice()).toEqual([['positive', 'programsControl.passengerRemoved']]);
    });

    it.each([
        { status: 'completed', booking_id: 'booking-1', reason: 'departureFinished' },
        { status: 'cancelled', booking_id: 'booking-1', reason: 'departureFinished' },
        { status: 'underway', booking_id: null, reason: 'departureAlreadyLeft' },
    ])('says why it takes nobody off once the departure is $status', async ({ status, booking_id, reason }) => {
        const device = onDevice([guest('p1', { booking_id })], status);

        await remove('p1');

        expect(device.left()).toEqual({ passengers: ['p1'], checkIns: ['check-in-1', 'check-in-2'] });
        expect(notice()).toEqual([['negative', `programsControl.${reason}`]]);
    });

    it('says that another device took them off meanwhile', async () => {
        const device = onDevice([]);

        await remove('p1');

        expect(device.left().checkIns).toEqual(['check-in-1', 'check-in-2']);
        expect(notice()).toEqual([['negative', 'programsControl.passengerAlreadyRemoved']]);
    });
});

it('undoes the check-in of a whole booking, even when no guest names it', async () => {
    const passengers = [guest('p1', { check_in_id: null }), guest('p2', { check_in_id: null })];
    const device = onDevice([...passengers, guest('p3', { booking_id: 'booking-2', check_in_id: 'check-in-2' })]);

    await useControlPanelUndoCheckIn().undoCheckInForBooking('booking-1', passengers as never);

    expect(device.left()).toEqual({ passengers: ['p3'], checkIns: ['check-in-2'] });
});
