import { DOMWrapper, enableAutoUnmount, flushPromises, type VueWrapper } from '@vue/test-utils';
import { Screen } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive, ref, shallowRef } from 'vue';
import AppTripsPage from '../../pages/AppTripsPage.vue';
import en from '../../utilities/locales/en';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const PROGRAM_ID = 'program-1';
const HOUR_HEIGHT = 44;

const mocks = vi.hoisted(() => ({
    context: {} as Record<string, unknown>,
    route: { name: 'trips', params: { programId: 'program-1' }, query: {} as Record<string, string> },
    openCreateModal: vi.fn(),
    openEditModal: vi.fn(),
}));

vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => mocks.route,
    useRouter: () => ({
        replace: ({ query }: { query: Record<string, string> }) => Object.assign(mocks.route.query, query),
    }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext(mocks.context),
}));

/** QCalendar draws its hours once it knows its width. */
class ResizeObserverStub {
    constructor(private readonly callback: (entries: unknown[]) => void) {}
    observe(): void {
        this.callback([{ contentRect: { width: 1000, height: 600 } }]);
    }
    unobserve(): void {}
    disconnect(): void {}
}

type Row = { id: string } & Record<string, unknown>;

/** `at` is a time in Toronto, in summer. */
function trip(id: string, at: string): Row {
    return {
        id,
        program_id: PROGRAM_ID,
        product_id: 'product-1',
        scheduled_departure_at: new Date(`${at}:00-04:00`),
    };
}

async function openPage(
    rows: { trips?: Row[]; bookings?: Row[]; voyages?: Row[]; waterRoutes?: Row[] },
    collections: Record<string, unknown> = {},
) {
    const collection = (initial: Row[] = []) => shallowRef(localCollection(initial));
    const trips = collection(rows.trips);
    const voyages = collection(rows.voyages);
    mocks.context = {
        activeProgramIdRef: ref(PROGRAM_ID),
        collections: {
            programs: collection([
                {
                    id: PROGRAM_ID,
                    timezone: 'America/Toronto',
                    start_date: '2026-01-01',
                    end_date: '2026-12-31',
                },
            ]),
            trips,
            products: collection([{ id: 'product-1', program_id: PROGRAM_ID, name: 'Tour', capacity: 12, water_route_id: 'route-1' }]),
            boat_types: collection(),
            water_routes: collection(rows.waterRoutes),
            bookings: collection(rows.bookings),
            voyages,
            template_days: collection(),
            template_day_slots: collection(),
            ...collections,
        },
    };

    const wrapper = mountPage(AppTripsPage, {
        locale: 'en',
        stubs: {
            AppTripUpsertModal: {
                template: '<div />',
                methods: { openCreateModal: mocks.openCreateModal, openEditModal: mocks.openEditModal },
            },
        },
    });
    await flushPromises();
    if (['day', 'week'].includes(mocks.route.query.view)) {
        await vi.waitFor(() => expect(wrapper.find('.q-calendar-day__day-interval').exists()).toBe(true));
    }
    await nextTick();

    return {
        wrapper,
        trips: trips.value,
        voyages: voyages.value,
        openingHour: () => wrapper.get('.q-calendar-day__scroll-area').element.scrollTop / HOUR_HEIGHT,
    };
}

const body = new DOMWrapper(document.body);

async function openDayMenu(day: string) {
    await body.get(`button[aria-label="Actions for ${day}"]`).trigger('click');
    await vi.waitFor(() => expect(body.find('.q-menu').exists()).toBe(true));

    return body.findAll('.q-menu .q-item').at(-1)!;
}

enableAutoUnmount(afterEach);

beforeEach(() => {
    vi.stubEnv('TZ', 'Asia/Tokyo');
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime('2026-06-15T18:00:00.000Z');
    mocks.route = reactive({ name: 'trips', params: { programId: PROGRAM_ID }, query: {} });
});

afterEach(() => {
    Screen.lt.sm = false;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

it('says that the program has no trip once they are loaded, not before', async () => {
    mocks.route.query.view = 'list';
    const { collection, finish } = loadingCollection<Row>([]);
    const { wrapper } = await openPage({}, { trips: shallowRef(collection) });
    expect(wrapper.text()).not.toContain(en.tripsList.empty);

    finish();
    await flushPromises();
    expect(wrapper.text()).toContain(en.tripsList.empty);
});

it('says that the program has no template day once they are loaded, not before', async () => {
    const { collection, finish } = loadingCollection<Row>([]);
    await openPage({}, { template_days: shallowRef(collection) });
    await openDayMenu('Monday, June 15');
    expect(body.get('.q-menu').text()).not.toContain(en.tripsCalendar.applyTemplateDayNoTemplates);

    finish();
    await flushPromises();
    expect(body.get('.q-menu').text()).toContain(en.tripsCalendar.applyTemplateDayNoTemplates);
});

describe('hours of the trips calendar', () => {
    it('opens an hour before the earliest trip of the week, and a sync does not move it', async () => {
        const { trips, openingHour } = await openPage({
            trips: [trip('monday', '2026-06-15T14:00'), trip('thursday', '2026-06-18T11:30')],
        });
        expect(openingHour()).toBe(10.5);

        trips.insert(trip('synced', '2026-06-16T07:00'));
        await flushPromises();
        expect(openingHour()).toBe(10.5);
    });

    it('opens at 8:00 on a week without trips, and again on the hour of the trips when back to today', async () => {
        const { openingHour } = await openPage({ trips: [trip('monday', '2026-06-15T14:00')] });

        await body.get('button[aria-label="Next period"]').trigger('click');
        await flushPromises();
        expect(openingHour()).toBe(8);

        await body.findAll('button').find((button) => button.text() === 'Today')!.trigger('click');
        await flushPromises();
        expect(openingHour()).toBe(13);
    });

    it.each([
        { isPhone: false, view: 'week' },
        { isPhone: true, view: 'day' },
    ])('opens on the $view (phone: $isPhone)', async ({ isPhone, view }) => {
        Screen.lt.sm = isPhone;
        await openPage({});

        expect(mocks.route.query.view).toBe(view);
    });
});

describe('click on the hours of the trips calendar', () => {
    const CELL_HEIGHT = 22;
    /** The browser rounds the position of the pointer, so it can be just above the cell that it clicks. */
    const TOP_PIXEL = -0.6;

    /** What a click on each half-hour of the day hits. */
    const cellsOf = (wrapper: VueWrapper) =>
        wrapper
            .findAll('.q-calendar-day__day-interval, .q-calendar-day__day-interval--section')
            .map((cell) => cell.get('div'));

    it.each([
        { cell: '00:00', at: TOP_PIXEL },
        { cell: '10:00', at: TOP_PIXEL },
        { cell: '10:00', at: CELL_HEIGHT / 2 },
        { cell: '10:00', at: CELL_HEIGHT - 0.5 },
        { cell: '10:30', at: CELL_HEIGHT - 0.5 },
        { cell: '23:30', at: CELL_HEIGHT - 0.5 },
    ])('offers $cell for a click at $at px from the top of its cell', async ({ cell, at }) => {
        Screen.lt.sm = true;
        const { wrapper } = await openPage({});
        const [hour, minute] = cell.split(':').map(Number);

        await cellsOf(wrapper)[hour * 2 + minute / 30].trigger('click', { clientY: at });

        expect(mocks.openCreateModal).toHaveBeenLastCalledWith({
            departureDate: '2026-06-15',
            departureTime: cell,
        });
    });

    it('offers nothing on a day outside of the program', async () => {
        mocks.openCreateModal.mockClear();
        mocks.route.query.view = 'week';
        vi.setSystemTime('2026-12-31T18:00:00.000Z');
        const { wrapper } = await openPage({});
        // Sunday, December 27 to Saturday, January 2: the program ends on Thursday.
        const tenOClock = wrapper
            .findAll('.q-calendar-day__day')
            .map((day) => day.findAll('.q-calendar-day__day-interval')[10].get('div'));

        await tenOClock[5].trigger('click');
        expect(mocks.openCreateModal).not.toHaveBeenCalled();

        await tenOClock[4].trigger('click');
        expect(mocks.openCreateModal).toHaveBeenCalledExactlyOnceWith({
            departureDate: '2026-12-31',
            departureTime: '10:00',
        });
    });

    it("offers a time that the device's own clock skips", async () => {
        vi.stubEnv('TZ', 'America/Toronto');
        vi.setSystemTime('2026-03-08T18:00:00.000Z');
        Screen.lt.sm = true;
        const { wrapper } = await openPage({});

        await cellsOf(wrapper)[5].trigger('click', { clientY: CELL_HEIGHT / 2 });

        expect(mocks.openCreateModal).toHaveBeenLastCalledWith({
            departureDate: '2026-03-08',
            departureTime: '02:30',
        });
    });
});

describe('click on a trip', () => {
    it.each(['day', 'week', 'month', 'list'])('opens it from the %s, and not a new one', async (view) => {
        mocks.openCreateModal.mockClear();
        mocks.openEditModal.mockClear();
        mocks.route.query.view = view;
        const { wrapper } = await openPage({ trips: [trip('monday', '2026-06-15T14:00')] });

        const names = (text: string) => text.includes('Tour');
        await vi.waitFor(() => expect(wrapper.findAll('button').some((button) => names(button.text()))).toBe(true));
        await wrapper.findAll('button').find((button) => names(button.text()))!.trigger('click');

        expect(mocks.openEditModal).toHaveBeenCalledExactlyOnceWith('monday');
        expect(mocks.openCreateModal).not.toHaveBeenCalled();
    });
});

describe('a trip that ends on a later day', () => {
    const route = (minutes: number | null): Row => ({
        id: 'route-1',
        program_id: PROGRAM_ID,
        name: 'Loop',
        duration_minutes: minutes,
    });
    /** Of the block of the only trip: what it shows, how a screen reader names it, and its height in hours. */
    async function openBlock(view: string, at: string, minutes: number | null) {
        mocks.route.query.view = view;
        const { wrapper } = await openPage({
            trips: [trip('trip-1', at)],
            waterRoutes: [route(minutes)],
        });
        const button = await vi.waitFor(() => {
            const shown = wrapper.findAll('button').filter((one) => one.text().includes('Tour'));
            expect(shown).toHaveLength(1);
            return shown[0];
        });

        return {
            text: button.text().replace(/\s+/g, ' '),
            name: button.attributes('aria-label')?.replace(/\s+/g, ' '),
            hours: () => parseFloat((button.element.parentElement as HTMLElement).style.height) / HOUR_HEIGHT,
        };
    }

    it.each([
        { at: '2026-06-15T23:00', minutes: 90, end: 'until Tuesday 12:30 a.m.', hours: 1 },
        { at: '2026-06-15T10:00', minutes: 25 * 60, end: 'until Tuesday 11:00 a.m.', hours: 14 },
        { at: '2026-06-15T10:00', minutes: 52 * 60, end: 'until Wednesday 2:00 p.m.', hours: 14 },
    ])('says when after $minutes minutes, and stops at midnight', async ({ at, minutes, end, hours }) => {
        const day = await openBlock('day', at, minutes);
        expect(day.text).toContain(`· Tour · ${end} ·`);
        expect(day.hours()).toBe(hours);

        const week = await openBlock('week', at, minutes);
        expect(week.text).toMatch(new RegExp(`Tour · ${end}$`));
        expect(week.name!.startsWith(week.text)).toBe(true);
        expect(week.hours()).toBe(hours);

        expect((await openBlock('month', at, minutes)).text).toContain(`· Tour · ${end} ·`);
    });

    it.each([
        { at: '2026-06-15T10:00', minutes: 90 },
        { at: '2026-06-15T22:30', minutes: 90 },
        { at: '2026-06-15T23:45', minutes: null },
    ])('says nothing for $minutes minutes from $at', async ({ at, minutes }) => {
        expect((await openBlock('day', at, minutes)).text).not.toContain('until');
    });
});

describe('cancelled trips', () => {
    const voyage = (id: string, tripId: string, status: string) => ({
        id,
        program_id: PROGRAM_ID,
        trip_id: tripId,
        status,
    });
    /** The names of the buttons that open a trip, as a screen reader says them. */
    const tripNames = () =>
        body
            .findAll('button')
            .map((button) => {
                const ids = button.attributes('aria-labelledby')?.split(' ');
                return (
                    ids?.map((id) => document.getElementById(id)?.textContent?.trim()).join(' ') ??
                    button.attributes('aria-label') ??
                    button.text()
                );
            })
            .filter((name) => name.includes('Tour'));

    it.each(['day', 'week', 'month', 'list'])('are marked in the %s, live', async (view) => {
        mocks.route.query.view = view;
        const { voyages } = await openPage({
            trips: [trip('active', '2026-06-15T10:00'), trip('cancelled', '2026-06-15T14:00')],
            voyages: [voyage('v1', 'active', 'ready'), voyage('v2', 'cancelled', 'cancelled')],
        });
        const marks = () => tripNames().map((name) => name.includes('Cancelled'));

        await vi.waitFor(() => expect(marks()).toEqual([false, true]));
        expect(body.text().match(/event_busy/g)).toHaveLength(1);

        voyages.update('v2', (draft) => {
            draft.status = 'draft';
        });
        voyages.update('v1', (draft) => {
            draft.status = 'cancelled';
        });
        await flushPromises();
        expect(marks()).toEqual([true, false]);
    });

    it('show their whole time before the icon in the month, and keep their name when a narrow day hides the rest', async () => {
        mocks.route.query = { view: 'month' };
        const { wrapper } = await openPage({
            trips: [trip('trip-1', '2026-06-15T22:48')],
            voyages: [{ id: 'voyage-1', program_id: PROGRAM_ID, trip_id: 'trip-1', status: 'cancelled' }],
        });
        const block = await vi.waitFor(() => {
            const shown = wrapper.findAll('button').filter((one) => one.text().includes('Tour'));
            expect(shown).toHaveLength(1);
            return shown[0];
        });

        expect(block.findAll('.whitespace-nowrap').map((part) => part.text())).toEqual(['10:48', 'p.m.']);
        expect(block.text().replace(/\s+/g, ' ')).toMatch(/^10:48 p\.m\. ?event_busy ?· Cancelled · Tour/);
        expect(block.attributes('aria-label')?.replace(/\s/g, ' ')).toMatch(/^10:48 p\.m\. · Cancelled · Tour/);
    });

    it('follow the current departure of a trip that has several', async () => {
        mocks.route.query.view = 'list';
        await openPage({
            trips: [trip('sailed', '2026-06-15T10:00'), trip('cancelled', '2026-06-15T14:00')],
            voyages: [
                voyage('v1', 'sailed', 'cancelled'),
                voyage('v2', 'sailed', 'completed'),
                voyage('v3', 'cancelled', 'draft'),
                voyage('v4', 'cancelled', 'cancelled'),
            ],
        });

        expect(tripNames().map((name) => name.includes('Cancelled'))).toEqual([false, true]);
    });
});

describe('deletion of the trips of a day', () => {
    const DAY = 'Monday, June 15';
    const TRIPS = [
        trip('free', '2026-06-15T10:00'),
        trip('departed', '2026-06-15T12:00'),
        trip('booked', '2026-06-15T14:00'),
        trip('cancelled-booking', '2026-06-15T16:00'),
        trip('other-day', '2026-06-16T10:00'),
    ];
    const BOOKINGS = [
        { id: 'active', program_id: PROGRAM_ID, trip_id: 'booked', deleted_at: null },
        { id: 'cancelled', program_id: PROGRAM_ID, trip_id: 'cancelled-booking', deleted_at: '2026-06-01T10:00:00Z' },
    ];

    it('announces the day and the trips that the server accepts to delete, then deletes only them', async () => {
        const { trips } = await openPage({
            trips: TRIPS,
            bookings: BOOKINGS,
            voyages: [{ id: 'voyage-1', program_id: PROGRAM_ID, trip_id: 'departed' }],
        });

        const remove = await openDayMenu(DAY);
        expect(remove.text()).toContain('2 trips without a booking');
        await remove.trigger('click');

        const dialog = body.get('[role="alertdialog"]');
        expect(dialog.get('h2').text()).toBe('Delete 2 trips on Monday, June 15?');
        expect(dialog.findAll('p').map((line) => line.text())).toEqual([
            '2 other trips stay: they have a booking, active or cancelled.',
            '1 trip to delete has a voyage: it stays on the Voyages page.',
            'No email will be sent. This cannot be undone.',
        ]);

        // Synced while the dialog is open: not in the number that it announces.
        trips.insert(trip('new', '2026-06-15T18:00'));
        const confirm = dialog.findAll('button').find((button) => button.text() === 'Delete 2 trips')!;
        await vi.waitFor(async () => {
            await confirm.trigger('click');
            expect(trips.toArray.map((row) => row.id).sort()).toEqual([
                'booked',
                'cancelled-booking',
                'new',
                'other-day',
            ]);
        }, { timeout: 4000 });
    });

    it.each([
        { reason: 'No trips on this day', trips: [] },
        { reason: 'They all have a booking, active or cancelled', trips: [trip('booked', '2026-06-15T14:00')] },
    ])('is off when there is nothing to delete: $reason', async ({ reason, trips }) => {
        await openPage({ trips, bookings: BOOKINGS });

        const remove = await openDayMenu(DAY);

        expect(remove.attributes('aria-disabled')).toBe('true');
        expect(remove.text()).toContain(reason);
    });
});
