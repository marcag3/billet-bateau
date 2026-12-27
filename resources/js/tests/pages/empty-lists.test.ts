import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { QLayout, QPageContainer, Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h, ref, shallowRef } from 'vue';
import AppBoatEditPage from '../../pages/AppBoatEditPage.vue';
import AppBoatsPage from '../../pages/AppBoatsPage.vue';
import AppControlAttendancePage from '../../pages/AppControlAttendancePage.vue';
import AppControlBookingEditPage from '../../pages/AppControlBookingEditPage.vue';
import AppControlBookingsPage from '../../pages/AppControlBookingsPage.vue';
import AppControlVoyageEditPage from '../../pages/AppControlVoyageEditPage.vue';
import AppControlVoyagesPage from '../../pages/AppControlVoyagesPage.vue';
import AppGuidesPage from '../../pages/AppGuidesPage.vue';
import AppProductsPage from '../../pages/AppProductsPage.vue';
import AppProgramControlPanelPage from '../../pages/AppProgramControlPanelPage.vue';
import AppTemplateDayEditPage from '../../pages/AppTemplateDayEditPage.vue';
import AppTemplateDaysPage from '../../pages/AppTemplateDaysPage.vue';
import AppTicketTypesPage from '../../pages/AppTicketTypesPage.vue';
import AppTripsPage from '../../pages/AppTripsPage.vue';
import { quasarOptions } from '../../quasar.options';
import { i18n } from '../../utilities/i18n';
import { loadingCollection, localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({
        params: { programId: 'program-1', boatId: 'gone', templateDayId: 'gone', bookingId: 'gone', voyageId: 'gone' },
        query: { view: 'list' },
    }),
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
    onBeforeRouteLeave: vi.fn(),
    onBeforeRouteUpdate: vi.fn(),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => mocks.context }));

const program = { id: 'program-1', timezone: 'America/Toronto', start_date: '2026-01-01', end_date: '2026-12-31' };

function mountPage(page: object, table: string, collection: ReturnType<typeof shallowRef<unknown>>) {
    const others: Record<string, unknown> = { programs: shallowRef(localCollection([program])) };
    mocks.context = {
        activeProgramIdRef: ref(program.id),
        collections: new Proxy({} as Record<string, unknown>, {
            get: (_, name: string) => (name === table ? collection : (others[name] ??= shallowRef(localCollection()))),
        }),
    };

    return mount(
        { render: () => h(QLayout, () => h(QPageContainer, () => h(page))) },
        { attachTo: document.body, global: { plugins: [createPinia(), [Quasar, quasarOptions], i18n], stubs: { RouterLink: true } } },
    );
}

enableAutoUnmount(afterEach);
beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe.each([
    ['ticket types', AppTicketTypesPage, 'ticket_types', 'No ticket types yet'],
    ['products', AppProductsPage, 'products', 'No products yet'],
    ['boats', AppBoatsPage, 'boats', 'No boats yet'],
    ['template days', AppTemplateDaysPage, 'template_days', 'No template days yet'],
    ['guides', AppGuidesPage, 'guides', 'No guides yet'],
    ['trips', AppTripsPage, 'trips', 'No trips yet'],
    ['control panel', AppProgramControlPanelPage, 'bookings', 'No trips scheduled for this day'],
    ['bookings', AppControlBookingsPage, 'bookings', 'No bookings'],
    ['voyages', AppControlVoyagesPage, 'voyages', 'No voyages'],
    ['attendance', AppControlAttendancePage, 'trips', 'No departures'],
    ['a boat that is gone', AppBoatEditPage, 'boats', 'This boat is not in this program'],
    ['a template day that is gone', AppTemplateDayEditPage, 'template_days', 'This template day could not be loaded'],
    ['a booking that is gone', AppControlBookingEditPage, 'bookings', 'Booking not found'],
    ['a voyage that is gone', AppControlVoyageEditPage, 'voyages', 'Voyage not found'],
])('without any row, the page of %s', (_name, page, table, message) => {
    it('says so once the rows are loaded, not before', async () => {
        const collection = shallowRef<unknown>(null);
        const wrapper = mountPage(page, table, collection);
        await flushPromises();
        expect(wrapper.text()).not.toContain(message);

        const { collection: loading, finish } = loadingCollection([]);
        collection.value = loading;
        await flushPromises();
        expect(wrapper.text()).not.toContain(message);

        finish();
        await flushPromises();
        expect(wrapper.text()).toContain(message);
    });
});
