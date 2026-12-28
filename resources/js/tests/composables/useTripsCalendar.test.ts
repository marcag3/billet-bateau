import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { defineComponent, ref, shallowRef } from 'vue';
import { useTripsCalendar } from '../../composables/useTripsCalendar';
import { localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({
    context: {} as Record<string, unknown>,
    view: 'week',
}));

/** The key, then what it is about: « tripsCalendar.prev(date=…) ». */
const translate = vi.hoisted(() => (key: string, params?: Record<string, unknown>) =>
    params === undefined ? key : `${key}(${Object.entries(params).map(([name, value]) => `${name}=${value}`).join(' ')})`,
);

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({ locale: { value: 'en' }, t: translate }),
}));
vi.mock('vue-router', () => ({
    useRoute: () => ({ name: 'trips', params: { programId: 'program-1' }, query: { view: mocks.view } }),
    useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('quasar', async (importOriginal) => ({
    ...(await importOriginal<typeof import('quasar')>()),
    useQuasar: () => ({ screen: { lt: { sm: false } } }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext(mocks.context),
}));

function collectionOf(rows: Record<string, unknown>[]) {
    return shallowRef(localCollection(rows));
}

const TRIP = {
    id: 'trip-1',
    program_id: 'program-1',
    product_id: 'product-1',
    scheduled_departure_at: new Date('2026-06-15T23:30:00.000Z'),
};

async function mountCalendar({
    endDate,
    trips = [TRIP],
}: {
    endDate: string | null;
    trips?: (typeof TRIP)[];
}) {
    mocks.context = {
        activeProgramIdRef: ref('program-1'),
        collections: {
            programs: collectionOf([
                {
                    id: 'program-1',
                    timezone: 'America/Toronto',
                    start_date: '2026-01-01',
                    end_date: endDate,
                },
            ]),
            trips: collectionOf(trips),
            products: collectionOf([{ id: 'product-1', program_id: 'program-1', name: 'Tour', capacity: 12 }]),
            boat_types: collectionOf([]),
            water_routes: collectionOf([]),
            bookings: collectionOf([]),
            voyages: collectionOf([]),
            template_days: collectionOf([{ id: 'template-day-1', program_id: 'program-1', name: null }]),
        },
    };
    let calendar!: ReturnType<typeof useTripsCalendar>;
    mount(
        defineComponent({
            setup() {
                calendar = useTripsCalendar();
                return () => null;
            },
        }),
    );
    await flushPromises();

    return calendar;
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
        const calendar = await mountCalendar({ endDate: '2026-06-15' });

        expect(calendar.selectedDateStr.value).toBe('2026-06-15');
        expect(calendar.eventsForDay('2026-06-15')).toMatchObject([{ id: 'trip-1', time: '19:30' }]);
        expect(calendar.eventsForDay('2026-06-15')[0].title).toContain('7:30');
    });

    it('shows every trip of a program without an end date', async () => {
        const calendar = await mountCalendar({ endDate: null });

        expect(calendar.trips.value?.map((trip) => trip.id)).toEqual(['trip-1']);
    });

    it('lists the trips by departure date', async () => {
        const calendar = await mountCalendar({
            endDate: '2026-12-31',
            trips: [
                { ...TRIP, id: 'second', scheduled_departure_at: new Date('2026-06-16T02:21:00Z') },
                { ...TRIP, id: 'third', scheduled_departure_at: new Date('2026-10-01T10:00:00Z') },
                { ...TRIP, id: 'first', scheduled_departure_at: new Date('2026-06-15T23:59:00Z') },
            ],
        });

        expect(calendar.trips.value?.map((trip) => trip.id)).toEqual(['first', 'second', 'third']);
    });

    it('offers a template day without a name under a translated text', async () => {
        const calendar = await mountCalendar({ endDate: '2026-06-15' });

        expect(calendar.templateDayMenuOptions.value).toEqual([
            { id: 'template-day-1', name: 'templateDaysList.untitled' },
        ]);
    });

    it.each([
        ['2025-12-31', false],
        ['2026-01-01', true],
        ['2026-06-15', true],
        ['2026-06-16', false],
    ])('knows whether %s is in the program: %s', async (ymd, expected) => {
        const calendar = await mountCalendar({ endDate: '2026-06-15' });

        expect(calendar.isInProgram(ymd)).toBe(expected);
    });

    it('sums up a trip without the details that it does not have', async () => {
        const calendar = await mountCalendar({ endDate: '2026-06-15' });

        expect(calendar.tripSummary(calendar.trips.value![0])).toMatch(
            /^tripsList\.scheduledDeparture: Jun 15, 2026.* · tripsList\.capacity: 12$/,
        );
    });

    it.each([
        ['day', 'Monday, June 15, 2026', '2026-06-14', '2026-06-16'],
        ['week', 'Jun 14, 2026 – Jun 20, 2026', '2026-06-08', '2026-06-22'],
        ['month', 'June 2026', '2026-05-15', '2026-07-15'],
    ] as const)('names the %s and moves by one', async (view, title, previous, next) => {
        mocks.view = view;
        const calendar = await mountCalendar({ endDate: '2026-12-31' });
        calendar.selectedDateStr.value = '2026-06-15';

        expect(calendar.calendarTitle.value).toBe(title);

        calendar.calendarNext();
        expect(calendar.selectedDateStr.value).toBe(next);

        calendar.selectedDateStr.value = '2026-06-15';
        calendar.calendarPrev();
        expect(calendar.selectedDateStr.value).toBe(previous);
    });
});
