import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import { useTripSeats } from '../../composables/useTripSeats';
import * as controlPanelQueries from '../../powersync/control-panel-queries';
import { localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({ locale: { value: 'en-US' }, t: (key: string) => key }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));
vi.mock('../../powersync/control-panel-queries', { spy: true });

enableAutoUnmount(afterEach);

const IDS = ['full', 'free', 'left'];

/** Three trips of 2 seats, with 2, 1 and 2 tickets. */
function openSeats(offered: string[] | null) {
    const booking_tickets = localCollection<{ id: string; booking_id: string }>(
        ['full', 'full', 'free', 'left', 'left'].map((trip, index) => ({ id: `ticket-${index}`, booking_id: `booking-${trip}` })),
    );
    mocks.context = {
        collections: {
            trips: shallowRef(localCollection(IDS.map((id) => ({ id, program_id: 'program-1', product_id: 'product-1' })))),
            products: shallowRef(localCollection([{ id: 'product-1', capacity: 2 }])),
            bookings: shallowRef(localCollection(IDS.map((id) => ({ id: `booking-${id}`, trip_id: id })))),
            booking_tickets: shallowRef(booking_tickets),
        },
    };
    const trips = shallowRef(offered && offered.map((id) => ({ id })));
    let seats!: ReturnType<typeof useTripSeats>;
    mount({
        setup() {
            seats = useTripSeats(ref('program-1'), trips);
            return () => null;
        },
    });

    return { ...seats, trips, booking_tickets };
}

describe('useTripSeats', () => {
    beforeEach(() => vi.clearAllMocks());

    it('counts the seats of the trips that the page offers, and reads no other', async () => {
        const { tripCardRows, hasSeats, trips } = openSeats(null);
        expect(tripCardRows.value).toBeNull();

        trips.value = [{ id: 'full' }, { id: 'free' }];
        await flushPromises();

        expect(tripCardRows.value?.map(({ id }) => id).sort()).toEqual(['free', 'full']);
        expect([hasSeats('full', 1), hasSeats('free', 1), hasSeats('free', 2)]).toEqual([false, true, false]);
    });

    it('follows the sales without building the query again, even when the list comes back with the same trips', async () => {
        const { hasSeats, trips, booking_tickets } = openSeats(['full', 'free']);
        vi.clearAllMocks();

        trips.value = [{ id: 'full' }, { id: 'free' }];
        booking_tickets.insert({ id: 'ticket-9', booking_id: 'booking-free' });
        await flushPromises();

        expect(hasSeats('free', 1)).toBe(false);
        expect(controlPanelQueries.buildControlPanelTripCardsQuery).not.toHaveBeenCalled();
    });

    it('does not build the query again when a trip leaves the list, only when a new one enters it', async () => {
        const { hasSeats, trips, booking_tickets } = openSeats(['full', 'free']);
        vi.clearAllMocks();

        trips.value = [{ id: 'free' }];
        booking_tickets.insert({ id: 'ticket-9', booking_id: 'booking-free' });
        await flushPromises();
        expect(hasSeats('free', 1)).toBe(false);
        expect(controlPanelQueries.buildControlPanelTripCardsQuery).not.toHaveBeenCalled();

        trips.value = [{ id: 'free' }, { id: 'left' }];
        await flushPromises();
        expect(hasSeats('left', 1)).toBe(false);
        expect(controlPanelQueries.buildControlPanelTripCardsQuery).toHaveBeenCalledOnce();
    });

    it('counts every seat before a write on a trip that is no longer offered', async () => {
        const { takeSeats } = openSeats(['free']);
        const write = vi.fn(async () => 'saved');

        await expect(takeSeats(() => ({ tripId: 'left', count: 1 }), write)).rejects.toThrow('programsControl.capacityFull');
        expect(write).not.toHaveBeenCalled();
        await expect(takeSeats(() => ({ tripId: 'free', count: 1 }), write)).resolves.toBe('saved');
    });
});
