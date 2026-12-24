import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { QLayout, QPageContainer, Quasar, Screen } from 'quasar';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { h, nextTick, ref, shallowRef, type Component } from 'vue';
import { createI18n } from 'vue-i18n';
import AppControlBookingsPage from '../../pages/AppControlBookingsPage.vue';
import AppControlVoyagesPage from '../../pages/AppControlVoyagesPage.vue';
import { quasarOptions } from '../../quasar.options';
import en from '../../utilities/locales/en';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { programId: 'program-1' }, query: { allDates: '1' } }),
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => mocks.context,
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

async function openPage(page: Component, { isPhone = false } = {}) {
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
            check_ins: collection(),
        },
    };

    const wrapper = mount(
        { render: () => h(QLayout, () => h(QPageContainer, () => h(page))) },
        {
            global: {
                plugins: [
                    [Quasar, quasarOptions],
                    createI18n({ legacy: false, locale: 'en', messages: { en } }),
                ],
                stubs: { RouterLink: true, AppControlBookingEditDialog: true, AppControlVoyageEditDialog: true },
            },
        },
    );
    await flushPromises();

    const rows = () => wrapper.findAll(isPhone ? 'article' : 'tbody tr').map((row) => row.text());

    return {
        wrapper,
        rows,
        names: () => rows().map((text) => /First|Second|Third|No trip/.exec(text)?.[0]),
    };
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
