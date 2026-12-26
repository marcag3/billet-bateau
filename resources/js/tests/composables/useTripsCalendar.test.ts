import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { defineComponent, ref, shallowRef } from 'vue';
import { useTripsCalendar } from '../../composables/useTripsCalendar';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({
    context: {} as Record<string, unknown>,
    view: 'week',
    notify: vi.fn(),
    push: vi.fn(),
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
    useRouter: () => ({ replace: vi.fn(), push: mocks.push }),
}));
vi.mock('quasar', async (importOriginal) => ({
    ...(await importOriginal<typeof import('quasar')>()),
    useQuasar: () => ({ notify: mocks.notify, screen: { lt: { sm: false } } }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => mocks.context,
}));
vi.mock('../../composables/useConfirmDialog', () => ({
    useConfirmDialog: () => ({ confirm: vi.fn() }),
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
    slots = [],
}: {
    endDate: string | null;
    trips?: (typeof TRIP)[];
    slots?: Record<string, unknown>[];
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
            template_day_slots: collectionOf(slots),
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

        expect(calendar.trips.value.map((trip) => trip.id)).toEqual(['trip-1']);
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

        expect(calendar.trips.value.map((trip) => trip.id)).toEqual(['first', 'second', 'third']);
    });

    it('offers a template day without a name under a translated text', async () => {
        const calendar = await mountCalendar({ endDate: '2026-06-15' });

        expect(calendar.templateDayMenuOptions.value).toEqual([
            { id: 'template-day-1', name: 'templateDaysList.untitled' },
        ]);
    });

    it('copies the constraints of each slot onto the trip that it creates', async () => {
        const slot = {
            template_day_id: 'template-day-1',
            product_id: 'product-1',
        };
        const constraints = JSON.stringify({ policy: 'custom', allowed_ticket_type_ids: ['adult'], min_per_booking: 2 });
        const calendar = await mountCalendar({
            endDate: '2026-12-31',
            trips: [],
            slots: [
                { ...slot, id: 'slot-1', sort_order: 0, departure_time: '10:00:00', ticket_setup: constraints },
                { ...slot, id: 'slot-2', sort_order: 1, departure_time: '11:00:00', ticket_setup: null },
            ],
        });

        calendar.onApplyTemplateDay('template-day-1', '2026-07-01');
        await vi.waitFor(() => expect(calendar.trips.value).toHaveLength(2));

        const { trips } = mocks.context.collections as { trips: ReturnType<typeof collectionOf> };
        expect(trips.value.toArray.map((trip) => trip.ticket_setup)).toEqual([constraints, null]);
    });

    describe('applying a template day', () => {
        const slot = { template_day_id: 'template-day-1', sort_order: 0, ticket_setup: null };

        async function apply(slots: Record<string, unknown>[], failingTimes: string[] = []) {
            mocks.notify.mockClear();
            const calendar = await mountCalendar({
                endDate: '2026-12-31',
                trips: [],
                slots: slots.map((row, index) => ({ ...slot, id: `slot-${index}`, ...row })),
            });
            const { trips } = mocks.context.collections as { trips: ReturnType<typeof collectionOf> };
            const insert = trips.value.insert.bind(trips.value);
            vi.spyOn(trips.value, 'insert').mockImplementation((row, config) => {
                if (failingTimes.some((time) => String((row as typeof TRIP).scheduled_departure_at).includes(time))) {
                    throw new Error('Disk full');
                }
                return insert(row, config);
            });
            calendar.onApplyTemplateDay('template-day-1', '2026-07-01');
            await vi.waitFor(() => expect(mocks.notify).toHaveBeenCalledOnce());

            return {
                notice: mocks.notify.mock.calls[0][0],
                trips: trips.value.toArray as unknown as Record<string, unknown>[],
            };
        }

        it('creates trips of the product of the slot, whatever its former capacity', async () => {
            const { notice, trips } = await apply([
                { departure_time: '10:00:00', product_id: 'product-1', capacity: 99, boat_type_id: 'gone' },
            ]);

            expect(trips).toMatchObject([
                { product_id: 'product-1', scheduled_departure_at: '2026-07-01T14:00:00.000Z' },
            ]);
            expect(notice).toMatchObject({
                type: 'positive',
                message: 'tripsCalendar.applyTemplateDaySuccess(created=1)',
            });
        });

        it('names the times without a product, in order, and leads to the template day until it is closed', async () => {
            const { notice, trips } = await apply([
                { departure_time: '15:30:00', product_id: 'deleted-product' },
                { departure_time: '10:00:00', product_id: 'product-1' },
                // Would match the product by its details: only a choice counts.
                { departure_time: '09:00:00', product_id: null, capacity: 12, boat_type_id: null, water_route_id: null },
            ]);

            expect(trips).toHaveLength(1);
            expect(notice).toMatchObject({ type: 'warning', timeout: 0 });
            expect(notice.message).toBe(
                'tripsCalendar.applyTemplateDaySkipped(date=Wednesday, July 1 created=1 skipped=2)',
            );
            expect(notice.caption.replace(/[\u00a0\u202f]/g, ' ').split('\n')).toEqual([
                'tripsCalendar.applyTemplateDayNoProduct(times=9:00 a.m., 3:30 p.m. name=templateDaysList.untitled)',
                'tripsCalendar.applyTemplateDayThenAddByHand',
            ]);

            notice.actions[0].handler();
            expect(mocks.push).toHaveBeenCalledWith({
                name: 'template-days.edit',
                params: { programId: 'program-1', templateDayId: 'template-day-1' },
            });
        });

        it('tells a failed write apart from a missing product', async () => {
            const { notice } = await apply(
                [
                    { departure_time: '10:00:00', product_id: 'product-1' },
                    { departure_time: '11:00:00', product_id: null },
                ],
                ['T14:00'],
            );

            expect(notice.message).toContain('created=0 skipped=2');
            expect(notice.caption.replace(/[\u00a0\u202f]/g, ' ').split('\n')).toEqual([
                'tripsCalendar.applyTemplateDayNoProduct(times=11:00 a.m. name=templateDaysList.untitled)',
                'tripsCalendar.applyTemplateDayNotSaved(times=10:00 a.m.)',
                'tripsCalendar.applyTemplateDayThenApplyAgain',
            ]);
        });
    });

    it('sums up a trip without the details that it does not have', async () => {
        const calendar = await mountCalendar({ endDate: '2026-06-15' });

        expect(calendar.tripSummary(calendar.trips.value[0])).toMatch(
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
