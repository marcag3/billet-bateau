import { beforeEach, describe, expect, it, vi } from 'vitest';
import { shallowRef } from 'vue';
import type { ControlPanelTripCardModel } from '../../composables/useControlPanelDayBoard';
import { useControlPanelWalkInBooking } from '../../composables/useControlPanelWalkInBooking';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown>, notify: vi.fn() }));

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({
        t: (key: string, named?: { reason: string }) => (named ? `${key}: ${named.reason}` : key),
    }),
}));
vi.mock('quasar', () => ({ useQuasar: () => ({ notify: mocks.notify }) }));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => mocks.context,
}));
vi.mock('../../powersync/write-together', async () => ({
    writeTogether: (await import('../mocks/write-together')).writeTogetherInMemory,
}));

describe('useControlPanelWalkInBooking', () => {
    beforeEach(() => mocks.notify.mockReset());

    async function sell(input: { boards: boolean; voyage?: Record<string, unknown>; waterRouteId?: string | null }) {
        const collections = Object.fromEntries(
            ['bookings', 'booking_tickets', 'voyages', 'check_ins', 'passengers'].map((name) => [
                name,
                shallowRef(
                    localCollection<Record<string, unknown>>(
                        name === 'voyages' && input.voyage ? [input.voyage] : [],
                    ),
                ),
            ]),
        );
        mocks.context = { refreshOutboxSnapshot: vi.fn(), powerSyncDbRef: shallowRef({}), collections };
        const card = {
            trip: {
                id: 'trip-1',
                program_id: 'program-1',
                water_route_id: input.waterRouteId === undefined ? 'route-1' : input.waterRouteId,
                capacity: 5,
            },
            voyage: input.voyage ?? null,
            passengers: [],
            pendingBookingGroups: [],
        } as unknown as ControlPanelTripCardModel;

        await useControlPanelWalkInBooking().addWalkInBooking({
            card,
            programId: 'program-1',
            ticketQuantities: { adult: 2, child: 1 },
            contactName: 'Sam',
            contactEmail: null,
            contactPhone: null,
            country: 'CA',
            customFieldMap: {},
            boards: input.boards,
        });

        return {
            tickets: collections.booking_tickets.value.toArray,
            voyages: collections.voyages.value.toArray,
            passengers: collections.passengers.value.toArray,
            notices: mocks.notify.mock.calls.map(([{ type, message }]) => [type, message]),
        };
    }

    it('boards every ticket of the sale on a trip without a departure, with one notice', async () => {
        const { tickets, voyages, passengers, notices } = await sell({ boards: true });

        expect(tickets).toHaveLength(3);
        expect(voyages).toMatchObject([{ id: 'trip-1', status: 'ready' }]);
        expect(passengers.map((passenger) => passenger.booking_ticket_id).sort()).toEqual(
            tickets.map((ticket) => ticket.id).sort(),
        );
        expect(passengers.every(({ name, voyage_id }) => name === 'Sam' && voyage_id === 'trip-1')).toBe(true);
        expect(notices).toEqual([['positive', 'programsControl.walkInCheckedIn']]);
    });

    it('only saves the sale when asked to, even if the trip is boarding', async () => {
        const { tickets, passengers, notices } = await sell({
            boards: false,
            voyage: { id: 'voyage-1', trip_id: 'trip-1', status: 'ready' },
        });

        expect(tickets).toHaveLength(3);
        expect(passengers).toEqual([]);
        expect(notices).toEqual([['positive', 'programsControl.walkInAdded']]);
    });

    it('says that the sale exists when the boarding fails', async () => {
        const { tickets, passengers, notices } = await sell({ boards: true, waterRouteId: null });

        expect(tickets).toHaveLength(3);
        expect(passengers).toEqual([]);
        expect(notices).toEqual([
            ['negative', 'programsControl.walkInNotCheckedIn: programsControl.missingWaterRoute'],
        ]);
    });
});
