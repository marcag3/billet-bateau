import { enableAutoUnmount, flushPromises, type VueWrapper } from '@vue/test-utils';
import { Screen } from 'quasar';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick, ref, shallowRef, type Component } from 'vue';
import AppControlBookingsPage from '../../pages/AppControlBookingsPage.vue';
import AppControlVoyagesPage from '../../pages/AppControlVoyagesPage.vue';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { programId: 'program-1' }, query: { allDates: '1' } }),
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext(mocks.context),
}));

enableAutoUnmount(afterEach);
afterEach(() => {
    Screen.lt.sm = false;
});

/** The names follow the dates. As text, « Apr » comes before « Jan », and « 10:00 AM » before « 2:21 AM ». */
const DEPARTURES = [
    { name: 'Third', age: '9', at: new Date('2026-04-02T16:00:00Z') },
    { name: 'Second', age: '10', at: new Date('2026-01-05T15:00:00Z') },
    { name: 'First', age: '8', at: new Date('2026-01-05T07:21:00Z') },
];

async function openPage(page: Component, { isPhone = false, collections = {} as Record<string, unknown> } = {}) {
    Screen.lt.sm = isPhone;
    const collection = (rows: { id: string }[] = []) => shallowRef(localCollection(rows));
    const program_id = 'program-1';

    mocks.context = {
        activeProgramIdRef: ref(program_id),
        collections: {
            programs: collection([
                { id: program_id, timezone: 'America/Toronto', booking_questions: '["Age?"]' } as { id: string },
            ]),
            products: collection(DEPARTURES.map(({ name }) => ({ id: name, name }))),
            trips: collection(
                DEPARTURES.map(({ name, at }) => ({ id: name, program_id, product_id: name, scheduled_departure_at: at })),
            ),
            voyages: collection(
                DEPARTURES.map(({ name }) => ({ id: name, program_id, trip_id: name, status: 'ready' })),
            ),
            bookings: collection([
                { id: 'none', program_id, trip_id: null, contact_name: 'No trip' } as { id: string },
                ...DEPARTURES.map(({ name }) => ({ id: name, program_id, trip_id: name, contact_name: name })),
            ]),
            booking_tickets: collection(
                DEPARTURES.map(({ name, age }) => ({
                    id: name,
                    booking_id: name,
                    custom_fields: JSON.stringify({ 'Age?': age }),
                })),
            ),
            boat_types: collection(),
            water_routes: collection(),
            passengers: collection(),
            ...collections,
        },
    };

    const wrapper = mountPage(page, {
        locale: 'en',
        stubs: { AppControlBookingEditDialog: true, AppControlVoyageEditDialog: true },
    });
    await flushPromises();

    const rows = () => wrapper.findAll(isPhone ? 'article' : 'tbody tr').map((row) => row.text());

    return {
        wrapper,
        rows,
        names: () => rows().map((text) => /First|Second|Third|No trip/.exec(text)?.[0]),
    };
}

/** What the row of `name` shows under this column. */
function cellOf(wrapper: VueWrapper, name: string, column: string, isPhone: boolean): string | undefined {
    const row = wrapper.findAll(isPhone ? 'article' : 'tbody tr').find((candidate) => candidate.text().includes(name));
    const labels = wrapper.findAll(isPhone ? 'article:first-of-type dt' : 'thead th').map((label) => label.text());

    return row?.findAll(isPhone ? 'dd' : 'td')[labels.findIndex((label) => label.includes(column))]?.text();
}

describe.each([
    { page: AppControlVoyagesPage, title: 'voyages', withoutTrip: [] },
    { page: AppControlBookingsPage, title: 'bookings', withoutTrip: ['No trip'] },
])('departure of the $title', ({ page, withoutTrip }) => {
    it.each([{ isPhone: false }, { isPhone: true }])('sorts by date (phone: $isPhone)', async ({ isPhone }) => {
        const { wrapper, names, rows } = await openPage(page, { isPhone });

        expect(names()).toEqual([...withoutTrip, 'First', 'Second', 'Third']);
        expect(rows().at(-1)).toContain('Apr 2, 2026');

        await wrapper
            .get(isPhone ? 'button[aria-label="Descending order"]' : 'th[aria-sort="ascending"]')
            .trigger('click');
        expect(names()).toEqual(['Third', 'Second', 'First', ...withoutTrip]);
    });

    it('finds a departure by the text on screen', async () => {
        const { wrapper, names } = await openPage(page);

        wrapper.getComponent({ name: 'AppControlAdminTable' }).vm.$emit('update:search', 'Apr 2');
        await nextTick();

        expect(names()).toEqual(['Third']);
    });
});

describe('answers of the bookings', () => {
    it('sorts numbers by value', async () => {
        const { wrapper, names } = await openPage(AppControlBookingsPage);

        await wrapper.findAll('th').find((header) => header.text().includes('Age?'))?.trigger('click');

        expect(names()).toEqual(['No trip', 'First', 'Third', 'Second']);
    });
});

describe.each([{ isPhone: false }, { isPhone: true }])('numbers of a table that still loads (phone: $isPhone)', ({ isPhone }) => {
    const passengers = [{ id: 'p1', booking_id: 'First', voyage_id: 'First' }];
    const loaded = {
        booking_tickets: [{ id: 't1', booking_id: 'First' }],
        passengers,
    };

    it.each([
        { table: 'booking_tickets', before: ['—', 'Checked in'], totalBefore: '—' },
        { table: 'passengers', before: ['1', '—'], totalBefore: '1' },
    ] as const)('of the bookings, without the $table', async ({ table, before, totalBefore }) => {
        const { collection, finish } = loadingCollection<{ id: string }>(loaded[table] as unknown as { id: string }[]);
        const { wrapper } = await openPage(AppControlBookingsPage, {
            isPhone,
            collections: {
                ...Object.fromEntries(Object.entries(loaded).map(([name, rows]) => [name, shallowRef(localCollection<{ id: string }>(rows))])),
                [table]: shallowRef(collection),
            },
        });
        const total = () => wrapper.get('.q-chip').text();
        const cells = () => ['Tickets', 'Check-in'].map((label) => cellOf(wrapper, 'First', label, isPhone));

        expect(cells()).toEqual(before);
        expect(total()).toBe(`Total tickets: ${totalBefore}`);

        finish();
        await flushPromises();
        expect(cells()).toEqual(['1', 'Checked in']);
        expect(total()).toBe('Total tickets: 1');
    });

    it.each([
        { state: 'checked_in', expected: ['First'] },
        { state: 'not_checked_in', expected: ['No trip', 'Second', 'Third'] },
    ])('of the bookings, filtered by check-in without the passengers: $state', async ({ state, expected }) => {
        const { collection, finish } = loadingCollection<{ id: string }>(passengers);
        const { wrapper, names } = await openPage(AppControlBookingsPage, { isPhone, collections: { passengers: shallowRef(collection) } });
        wrapper.getComponent({ name: 'AppControlAdminTable' }).getComponent({ name: 'QSelect' }).vm.$emit('update:modelValue', [state]);
        await flushPromises();
        expect(names()).toEqual([]);
        expect(wrapper.text()).not.toContain('No bookings');

        finish();
        await flushPromises();
        expect(names()).toEqual(expected);
    });

    it('counts a guest whom two devices boarded once', async () => {
        const boardedTwice = ['p1', 'p2'].map((id) => ({ id, booking_id: 'First', booking_ticket_id: 't1', voyage_id: 'First' }));
        const collections = {
            booking_tickets: shallowRef(localCollection(['t1', 't2'].map((id) => ({ id, booking_id: 'First' })))),
            passengers: shallowRef(localCollection(boardedTwice)),
        };

        const bookings = await openPage(AppControlBookingsPage, { isPhone, collections });
        expect(cellOf(bookings.wrapper, 'First', 'Check-in', isPhone)).toMatch(/^Checked in\s+\(1\/2\)$/);

        const voyages = await openPage(AppControlVoyagesPage, { isPhone, collections });
        expect(cellOf(voyages.wrapper, 'First', 'Passengers', isPhone)).toBe('1');
    });

    it('of the voyages, without the passengers', async () => {
        const { collection, finish } = loadingCollection<{ id: string }>(passengers);
        const { wrapper } = await openPage(AppControlVoyagesPage, { isPhone, collections: { passengers: shallowRef(collection) } });
        const count = () => cellOf(wrapper, 'First', 'Passengers', isPhone);
        expect(count()).toBe('—');

        finish();
        await flushPromises();
        expect(count()).toBe('1');
    });
});
