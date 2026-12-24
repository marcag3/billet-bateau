import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createCollection, localOnlyCollectionOptions } from '@tanstack/db';
import { defineComponent, ref, shallowRef } from 'vue';
import { useTripsCalendar } from '../../composables/useTripsCalendar';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('vue-i18n', () => ({
    useI18n: () => ({ locale: { value: 'en' }, t: (key: string) => key }),
}));
vi.mock('vue-router', () => ({
    useRoute: () => ({ name: 'trips', params: { programId: 'program-1' }, query: { view: 'week' } }),
    useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('quasar', async (importOriginal) => ({
    ...(await importOriginal<typeof import('quasar')>()),
    useQuasar: () => ({ notify: vi.fn() }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => mocks.context,
}));
vi.mock('../../composables/useConfirmDialog', () => ({
    useConfirmDialog: () => ({ confirm: vi.fn() }),
}));

function collectionOf(rows: Record<string, unknown>[]) {
    return shallowRef(
        createCollection(
            localOnlyCollectionOptions({
                getKey: (row: Record<string, unknown>) => String(row.id),
                initialData: rows,
            }),
        ),
    );
}

enableAutoUnmount(afterEach);

describe('useTripsCalendar on a device in Tokyo', () => {
    beforeEach(() => {
        vi.stubEnv('TZ', 'Asia/Tokyo');
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime('2026-06-15T18:00:00.000Z');
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
    });

    it('places trips and today on the days of a program in Toronto', async () => {
        mocks.context = {
            activeProgramIdRef: ref('program-1'),
            collections: {
                programs: collectionOf([
                    {
                        id: 'program-1',
                        timezone: 'America/Toronto',
                        start_date: '2026-06-01',
                        end_date: '2026-06-15',
                    },
                ]),
                trips: collectionOf([
                    {
                        id: 'trip-1',
                        program_id: 'program-1',
                        product_id: 'product-1',
                        scheduled_departure_at: new Date('2026-06-15T23:30:00.000Z'),
                    },
                ]),
                products: collectionOf([{ id: 'product-1', program_id: 'program-1', name: 'Tour' }]),
                boat_types: collectionOf([]),
                water_routes: collectionOf([]),
                bookings: collectionOf([]),
                template_days: collectionOf([]),
                template_day_slots: collectionOf([]),
            },
        };
        let calendar!: ReturnType<typeof useTripsCalendar>;
        mount(
            defineComponent({
                setup() {
                    calendar = useTripsCalendar(ref(null));
                    return () => null;
                },
            }),
        );
        await flushPromises();

        expect(calendar.selectedDateStr.value).toBe('2026-06-15');
        expect(calendar.eventsForDay('2026-06-15')).toMatchObject([{ id: 'trip-1', time: '19:30' }]);
        expect(calendar.eventsForDay('2026-06-15')[0].title).toContain('7:30');
    });
});
