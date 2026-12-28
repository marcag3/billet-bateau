import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import AppControlAttendancePage from '../../pages/AppControlAttendancePage.vue';
import { controlContextNamedRoute } from '../../utilities/control-context-route';
import en from '../../utilities/locales/en';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext(mocks.context),
}));

enableAutoUnmount(afterEach);

/** One departure at noon in Toronto on each of these days. */
const DEPARTURE_DAYS = ['2026-01-01', '2026-06-08', '2026-06-09', '2026-06-12', '2026-06-15', '2026-06-16', '2026-12-31'];

async function openPage(query = '', collections: Record<string, unknown> = {}) {
    const collection = (rows: { id: string }[] = []) => shallowRef(localCollection(rows));
    const program_id = 'toronto';
    const program = {
        id: program_id,
        timezone: 'America/Toronto',
        start_date: '2026-01-01',
        end_date: '2026-12-31',
    };

    mocks.context = {
        activeProgramIdRef: ref(program_id),
        collections: {
            programs: collection([program]),
            products: collection(DEPARTURE_DAYS.map((day) => ({ id: day, name: day }))),
            trips: collection(
                DEPARTURE_DAYS.map((day) => ({
                    id: day,
                    program_id,
                    product_id: day,
                    scheduled_departure_at: new Date(`${day}T16:00:00Z`),
                })),
            ),
            voyages: collection(),
            bookings: collection(),
            booking_tickets: collection(),
            passengers: collection(),
            ...collections,
        },
    };

    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/:programId/attendance', name: 'control.attendance', component: AppControlAttendancePage },
            { path: '/:programId/voyages', name: 'control.voyages.list', component: { render: () => null } },
        ],
    });
    await router.push(`/toronto/attendance${query}`);

    const wrapper = mountPage(AppControlAttendancePage, { locale: 'en', router });
    await flushPromises();

    const field = (label: string) => wrapper.get<HTMLInputElement>(`input[aria-label="${label}"]`);
    const shortcuts = () => wrapper.findAll('button[aria-pressed]');

    return {
        wrapper,
        router,
        url: () => router.currentRoute.value.fullPath.replace('/toronto/attendance', ''),
        days: () => wrapper.findAll('tbody tr').map((row) => /\d{4}-\d{2}-\d{2}/.exec(row.text())?.[0]),
        dates: () => [field('From').element.value, field('To').element.value],
        activeShortcuts: () =>
            shortcuts()
                .filter((button) => button.attributes('aria-pressed') === 'true')
                .map((button) => button.get('.block').text()),
        choose: async (label: string) => {
            await shortcuts().find((button) => button.text().includes(label))!.trigger('click');
            await flushPromises();
        },
        type: async (label: string, value: string) => {
            await field(label).setValue(value);
            await flushPromises();
        },
        goBack: async () => {
            router.back();
            await flushPromises();
        },
    };
}

describe('period of the attendance page, on a device in Tokyo', () => {
    beforeEach(() => {
        vi.stubEnv('TZ', 'Asia/Tokyo');
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        // June 16, 11:30 in Tokyo; June 15, 22:30 in Toronto.
        vi.setSystemTime('2026-06-16T02:30:00.000Z');
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
    });

    it('opens on today in the timezone of the program', async () => {
        const page = await openPage();

        expect(page.days()).toEqual(['2026-06-15']);
        expect(page.dates()).toEqual(['2026-06-15', '2026-06-15']);
        expect(page.activeShortcuts()).toEqual(['Today']);
    });

    it('opens on the day chosen in the control pages', async () => {
        const page = await openPage('?date=2026-06-12');

        expect(page.days()).toEqual(['2026-06-12']);
        expect(page.activeShortcuts()).toEqual([]);
    });

    it('shows today and the six days before, and keeps following today after a reload', async () => {
        const page = await openPage();
        await page.choose('Last 7 days');

        expect(page.days()).toEqual(['2026-06-09', '2026-06-12', '2026-06-15']);
        expect(page.activeShortcuts()).toEqual(['Last 7 days']);
        expect(page.url()).toBe('?period=last7days');

        vi.setSystemTime('2026-06-17T02:30:00.000Z');
        expect((await openPage(page.url())).dates()).toEqual(['2026-06-10', '2026-06-16']);
    });

    it('shows the whole program', async () => {
        const page = await openPage();
        await page.choose('Whole program');

        expect(page.days()).toEqual(DEPARTURE_DAYS);
        expect(page.dates()).toEqual(['2026-01-01', '2026-12-31']);
        expect(page.activeShortcuts()).toEqual(['Whole program']);
        expect(page.url()).toBe('?period=program');
    });

    it('returns to today without changing the day of the control pages', async () => {
        const page = await openPage('?date=2026-06-12');
        await page.choose('Today');

        expect(page.days()).toEqual(['2026-06-15']);
        expect(page.activeShortcuts()).toEqual(['Today']);
        expect(page.url()).toBe('?date=2026-06-12&period=today');
    });

    it('leaves the default out of the address', async () => {
        const page = await openPage('?period=program');
        await page.choose('Today');

        expect(page.url()).toBe('');
    });

    it('keeps typed dates in the address', async () => {
        const page = await openPage('?finishedTrips=1');
        await page.type('From', '2026-06-09');
        await page.type('To', '2026-06-12');

        expect(page.days()).toEqual(['2026-06-09', '2026-06-12']);
        expect(page.activeShortcuts()).toEqual([]);
        expect(page.url()).toBe('?finishedTrips=1&from=2026-06-09&to=2026-06-12');
        expect((await openPage(page.url())).days()).toEqual(['2026-06-09', '2026-06-12']);
    });

    it('goes back to the shortcut in one step, however many dates were typed', async () => {
        const page = await openPage('?period=last7days');
        await page.type('From', '2026-06-01');
        await page.type('From', '2026-06-12');
        await page.goBack();

        expect(page.url()).toBe('?period=last7days');
        expect(page.dates()).toEqual(['2026-06-09', '2026-06-15']);
    });

    it.each([
        { field: 'To', value: '2026-06-01', message: en.programsAttendance.endBeforeStart },
        { field: 'From', value: '', message: en.programsAttendance.incompleteDate },
        { field: 'From', value: '0202-06-01', message: en.programsAttendance.incompleteDate },
    ])('keeps the period when "$field" becomes "$value"', async ({ field, value, message }) => {
        const page = await openPage('?period=last7days');
        await page.type(field, value);

        expect(page.wrapper.text()).toContain(message);
        expect(page.wrapper.text()).toContain('Still showing Jun 9, 2026 to Jun 15, 2026.');
        expect(page.days()).toEqual(['2026-06-09', '2026-06-12', '2026-06-15']);
        expect(page.url()).toBe('?period=last7days');

        await page.choose('Last 7 days');
        expect(page.wrapper.text()).not.toContain(message);
        expect(page.dates()).toEqual(['2026-06-09', '2026-06-15']);
    });

    it.each([
        'period=year',
        'from=2026-06-12',
        'from=2026-06-12&to=2026-06-09',
        'from=2026-02-31&to=2026-06-09',
        'from=&to=',
    ])('ignores the invalid address ?%s', async (query) => {
        expect((await openPage(`?${query}`)).days()).toEqual(['2026-06-15']);
    });

    describe('while a part of the data loads', () => {
        const program_id = 'toronto';
        const ROWS: Record<string, ({ id: string } & Record<string, unknown>)[]> = {
            programs: [{ id: program_id, timezone: 'America/Toronto', start_date: '2026-01-01', end_date: '2026-12-31' }],
            voyages: [{ id: 'v1', program_id, trip_id: '2026-06-15', status: 'underway' }],
            bookings: [{ id: 'b1', program_id, trip_id: '2026-06-15', deleted_at: null }],
            booking_tickets: [
                { id: 't1', booking_id: 'b1' },
                { id: 't2', booking_id: 'b1' },
            ],
            passengers: [{ id: 'p1', voyage_id: 'v1', booking_id: 'b1', booking_ticket_id: 't1' }],
        };

        it.each(Object.keys(ROWS))('shows neither a number nor a departure before the %s', async (name) => {
            const { collection, finish } = loadingCollection(ROWS[name]);
            const page = await openPage('', {
                ...Object.fromEntries(Object.entries(ROWS).map(([table, rows]) => [table, shallowRef(localCollection(rows))])),
                [name]: shallowRef(collection),
            });
            const chips = () => page.wrapper.findAll('.q-chip').map((chip) => chip.text());

            expect(chips()).toHaveLength(6);
            expect(chips().every((chip) => chip.endsWith(': —'))).toBe(true);
            expect(page.days()).toEqual([]);

            finish();
            await flushPromises();
            expect(chips().slice(0, 4)).toEqual(['Present: 1', 'Absent: 1', 'Absence rate: 50%', 'Cancelled by guest: 0']);
            expect(page.days()).toEqual(['2026-06-15']);
        });
    });

    it('says when nothing leaves in the period', async () => {
        const page = await openPage('?from=2030-01-01&to=2030-01-31');

        expect(page.wrapper.text()).toContain(en.programsAttendance.empty);
        expect(page.dates()).toEqual(['2030-01-01', '2030-01-31']);
    });

    it('leaves the period behind on the other pages, and finds it with Back', async () => {
        const page = await openPage('?date=2026-06-12&period=program');
        await page.router.push(controlContextNamedRoute(page.router.currentRoute.value, 'control.voyages.list'));
        expect(page.router.currentRoute.value.fullPath).toBe('/toronto/voyages?date=2026-06-12');

        await page.goBack();
        expect(page.dates()).toEqual(['2026-01-01', '2026-12-31']);
    });
});
