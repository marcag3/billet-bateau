import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { shallowRef } from 'vue';
import { useControlPanelSeatRelease } from '../../composables/useControlPanelSeatRelease';
import type { TripWithRelationsRow } from '../../powersync/joined-queries';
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

const trip = { id: 'trip-1', scheduled_departure_at: '2026-06-15T18:00:00Z' } as TripWithRelationsRow;

beforeEach(() => {
    mocks.notify.mockReset();
    vi.useFakeTimers({ now: new Date('2026-06-15T17:58:00Z') });
});

afterEach(() => vi.useRealTimers());

it.each([
    { change: 'nothing', status: 'ready', departureAt: trip.scheduled_departure_at, notice: 'seatsReleased' },
    { change: 'the trip left', status: 'underway', departureAt: trip.scheduled_departure_at, notice: 'departureAlreadyLeft' },
    { change: 'the trip leaves later', status: 'ready', departureAt: '2026-06-15T19:00:00Z', notice: 'releaseSeatsTooEarly' },
])('looks at the trip again once staff confirm: $change', async ({ status, departureAt, notice }) => {
    const tickets = localCollection<{ id: string; released_at: string | null }>([{ id: 'ticket-1', released_at: null }]);
    mocks.context = {
        refreshOutboxSnapshot: vi.fn(),
        collections: {
            booking_tickets: shallowRef(tickets),
            voyages: shallowRef(localCollection([{ id: 'voyage-1', trip_id: 'trip-1', status }])),
        },
    };

    await useControlPanelSeatRelease().releaseSeats({ ...trip, scheduled_departure_at: departureAt }, ['ticket-1']);

    expect(mocks.notify.mock.lastCall?.[0].message).toBe(`programsControl.${notice}`);
    expect(tickets.get('ticket-1')?.released_at !== null).toBe(notice === 'seatsReleased');
});
