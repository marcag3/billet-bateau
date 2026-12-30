import { enableAutoUnmount } from '@vue/test-utils';
import { QSelect } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h, ref, shallowRef, type Component } from 'vue';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
// Before the pages: the model of the template days asks for the context while it is imported.
import { powerSyncContext } from '../mocks/powersync-context';
import { useProgramWorkspaceLayout } from '../../composables/useProgramWorkspaceLayout';
import AppBoatCreatePage from '../../pages/AppBoatCreatePage.vue';
import AppBoatEditPage from '../../pages/AppBoatEditPage.vue';
import AppControlBookingCreatePage from '../../pages/AppControlBookingCreatePage.vue';
import AppControlBookingEditPage from '../../pages/AppControlBookingEditPage.vue';
import AppControlVoyageCreatePage from '../../pages/AppControlVoyageCreatePage.vue';
import AppControlVoyageEditPage from '../../pages/AppControlVoyageEditPage.vue';
import AppProfilePage from '../../pages/AppProfilePage.vue';
import AppProgramCreatePage from '../../pages/AppProgramCreatePage.vue';
import AppProgramEditPage from '../../pages/AppProgramEditPage.vue';
import AppProgramMembersPage from '../../pages/AppProgramMembersPage.vue';
import AppTemplateDayCreatePage from '../../pages/AppTemplateDayCreatePage.vue';
import AppTemplateDayEditPage from '../../pages/AppTemplateDayEditPage.vue';
import { useAuthStore } from '../../store/auth.store';
import fr from '../../utilities/locales/fr';
import { button, question, settleDialogs } from '../mocks/dialogs';
import { localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';

const mocks = vi.hoisted(() => ({ context: { collections: {} } as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));
vi.mock('../../models/programs/program-membership.api', () => ({
    fetchProgramMembership: async () => ({ members: [], pending_invitations: [] }),
}));

enableAutoUnmount(afterEach);

const program_id = 'program-1';
const inProgram = (id: string, rest: Record<string, unknown> = {}) => ({ id, program_id, ...rest });

function useData(): void {
    const rows: Record<string, { id: string }[]> = {
        programs: [
            Object.assign(
                { id: program_id },
                { name: 'Programme', slug: 'programme', theme_color: '#000000', start_date: '2026-01-01', end_date: '2026-12-31', timezone: 'America/Toronto', booking_questions: null },
            ),
        ],
        program_user: [inProgram('member', { user_id: 'user-1', role: 'owner' })],
        boats: [inProgram('one', { name: 'Alouette', capacity: 4 }), inProgram('two', { name: 'Bernache', capacity: 4 })],
        products: [inProgram('product-1', { name: 'Rabaska', capacity: 10, water_route_id: 'route-1' })],
        water_routes: [inProgram('route-1', { name: 'Boucle', duration_minutes: 45 })],
        ticket_types: [inProgram('adult', { title: 'Adulte' })],
        trips: [inProgram('trip-1', { product_id: 'product-1', scheduled_departure_at: '2026-06-15T15:00:00Z' })],
        voyages: [inProgram('voyage-1', { trip_id: 'trip-1', water_route_id: 'route-1', status: 'ready', scheduled_departure_at: '2026-06-15T15:00:00Z' })],
        bookings: [inProgram('booking-1', { trip_id: 'trip-1', contact_name: 'Marie', deleted_at: null })],
        booking_tickets: [Object.assign({ id: 'ticket-1' }, { booking_id: 'booking-1', ticket_type_id: 'adult', name: 'Marie' })],
        template_days: [inProgram('day-1', { name: 'Semaine' })],
    };
    // The template days keep the first context they get.
    Object.assign(mocks.context, {
        activeProgramIdRef: ref(program_id),
        currentUserIdRef: ref('user-1'),
        collections: Object.fromEntries(Object.entries(rows).map(([name, list]) => [name, shallowRef(localCollection(list))])),
    });
}

let page: ReturnType<typeof mountPage>;

const collection = (name: string) =>
    (mocks.context.collections as Record<string, { value: ReturnType<typeof localCollection> }>)[name]!.value;

const field = (label: string) =>
    [...document.querySelectorAll<HTMLInputElement>('form :is(input, textarea)')].find(
        (input) => (input.getAttribute('aria-label') ?? input.closest('label')?.textContent ?? '').trim().startsWith(label),
    )!;

async function type(label: string, value: string): Promise<void> {
    const input = field(label);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settleDialogs();
}

async function choose(label: string, value: string): Promise<void> {
    page
        .findAllComponents(QSelect)
        .find((select) => select.props('label') === label)!
        .vm.$emit('update:modelValue', value);
    await settleDialogs();
}

type PageForm = { page: Component; label: string; params?: Record<string, string> };

const createPages: PageForm[] = [
    { page: AppBoatCreatePage, label: fr.boatsList.name },
    { page: AppControlBookingCreatePage, label: fr.publicBooking.contactName },
    { page: AppProgramCreatePage, label: fr.programsCreate.name },
    { page: AppTemplateDayCreatePage, label: fr.templateDaysList.name },
];
const editPages: PageForm[] = [
    { page: AppBoatEditPage, label: fr.boatsList.name, params: { boatId: 'one' } },
    { page: AppControlBookingEditPage, label: fr.publicBooking.contactName, params: { bookingId: 'booking-1' } },
    { page: AppControlVoyageEditPage, label: fr.programsControlAdmin.startedAt, params: { voyageId: 'voyage-1' } },
    { page: AppProfilePage, label: fr.profile.name },
    { page: AppProfilePage, label: fr.profile.newPassword },
    { page: AppProgramEditPage, label: fr.programsCreate.name },
    { page: AppProgramMembersPage, label: fr.programsInvite.emailLabel },
    { page: AppTemplateDayEditPage, label: fr.templateDaysList.name, params: { templateDayId: 'day-1' } },
];
const nameOf = ({ page, label }: PageForm) => ({ page: (page as { __name?: string }).__name, label });

/** The page after the list where it was opened, in the layout of its program. */
async function open({ page: component, params = {} }: PageForm) {
    const elsewhere = { template: '<p>Ailleurs</p>' };
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/', component: elsewhere },
            { path: `/:programId/form${Object.keys(params).map((name) => `/:${name}`).join('')}`, name: 'boats.edit', component, meta: { requiresSelectedProgram: true } },
            ...['boats.list', 'template-days.list', 'template-days.edit', 'programs.list', 'control.bookings.list', 'control.bookings.edit', 'control.voyages.list', 'control.voyages.edit'].map(
                (name) => ({ path: `/${name}/:programId?/:bookingId?/:voyageId?/:templateDayId?`, name, component: elsewhere }),
            ),
        ],
    });
    await router.push('/');
    await router.push(`/${program_id}/form/${Object.values(params).join('/')}`);
    const Layout = {
        setup() {
            useProgramWorkspaceLayout({ t: (key) => key, leftDrawerOpen: ref(false) });

            return () => h(RouterView);
        },
    };
    page = mountPage(Layout, { router, stubs: { AppDayCalendar: true } });
    await settleDialogs();

    return router;
}

async function answer(label: string): Promise<void> {
    button(label).click();
    await settleDialogs();
}

/** Whether the browser asks before the tab closes or reloads. */
const isUnloadHeld = (): boolean => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

/** The last button of the question, whose name may be the one of a button of the page. */
async function confirm(): Promise<void> {
    [...question()!.querySelectorAll('button')].at(-1)!.click();
    await settleDialogs();
}

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-15T14:00:00Z') });
    useData();
    useAuthStore().$patch({ user: { id: 'user-1', name: 'Marie', email: 'marie@example.com' } } as never);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    sessionStorage.clear();
    // The browser shows the page again.
    window.dispatchEvent(new Event('pageshow'));
});

describe.each([...createPages, ...editPages].map((form) => ({ ...nameOf(form), form })))('$page, « $label »', ({ form }) => {
    it('asks before the Back button loses what is typed', async () => {
        const router = await open(form);
        const { path } = router.currentRoute.value;
        await type(form.label, '2026-06-15T11:05');

        router.back();
        await settleDialogs();
        expect(question()?.textContent).toContain(fr.unsavedChanges.title);
        await answer(fr.unsavedChanges.keepEditing);
        expect(router.currentRoute.value.path).toBe(path);
        expect(field(form.label).value).toBe('2026-06-15T11:05');

        router.back();
        await settleDialogs();
        await answer(fr.unsavedChanges.discard);
        expect(question()).toBeNull();
        expect(router.currentRoute.value.path).toBe('/');
    });

    it('lets the browser ask before the tab closes, only while something would be lost', async () => {
        const listen = vi.spyOn(window, 'addEventListener');
        const stop = vi.spyOn(window, 'removeEventListener');
        /** One that stays would keep the page out of the back cache of the browser. */
        const listenerCount = () =>
            [listen, stop].map(({ mock }) => mock.calls.filter(([type]) => type === 'beforeunload').length).reduce((added, removed) => added - removed);
        const router = await open(form);
        const first = field(form.label).value;
        expect([isUnloadHeld(), listenerCount()]).toEqual([false, 0]);

        await type(form.label, '2026-06-15T11:05');
        expect(isUnloadHeld()).toBe(true);

        await type(form.label, first);
        expect([isUnloadHeld(), listenerCount()]).toEqual([false, 0]);

        await type(form.label, '2026-06-15T11:05');
        router.back();
        await settleDialogs();
        await answer(fr.unsavedChanges.discard);
        expect([isUnloadHeld(), listenerCount()]).toEqual([false, 0]);
    });

    it('leaves at once when it was only opened, or holds its first values again', async () => {
        const router = await open(form);
        const first = field(form.label).value;
        await type(form.label, '2026-06-15T11:05');
        await type(form.label, first);

        router.back();
        await settleDialogs();
        expect(question()).toBeNull();
        expect(router.currentRoute.value.path).toBe('/');
    });
});

// A date has no room for a space.
it.each([...createPages, ...editPages].filter(({ page }) => page !== AppControlVoyageEditPage).map((form) => ({ ...nameOf(form), form })))(
    '$page, « $label », asks nothing for a space alone',
    async ({ form }) => {
        const router = await open(form);
        await type(form.label, `${field(form.label).value} `);

        router.back();
        await settleDialogs();
        expect(question()).toBeNull();
        expect(router.currentRoute.value.path).toBe('/');
    },
);

describe('a program that is no longer theirs', () => {
    const loseAccess = async () => {
        collection('programs').delete(program_id);
        await settleDialogs();
    };

    it.each(createPages.map((form) => ({ ...nameOf(form), form })))('is left at once, whatever is typed on $page', async ({ form }) => {
        const router = await open(form);
        await type(form.label, 'Nouveau');
        await loseAccess();

        expect(question()).toBeNull();
        expect(router.currentRoute.value.name).toBe('programs.list');
    });

    it('is left even while the page asks about another one, and the next page asks again', async () => {
        const router = await open(createPages[0]!);
        await type(fr.boatsList.name, 'Nouveau');
        router.back();
        await settleDialogs();
        expect(question()).not.toBeNull();
        await loseAccess();

        expect(question()).toBeNull();
        expect(router.currentRoute.value.name).toBe('programs.list');

        collection('programs').insert({ id: program_id, name: 'Programme' } as never);
        await router.push(`/${program_id}/form/`);
        await settleDialogs();
        await type(fr.boatsList.name, 'Nouveau');
        void router.push('/');
        await settleDialogs();
        expect(question()).not.toBeNull();
    });
});

describe('a create page', () => {
    const fill: Record<string, () => Promise<void>> = {
        AppBoatCreatePage: () => type(fr.boatsList.capacity, '4'),
        AppControlBookingCreatePage: async () => {
            await choose(fr.programsControlAdmin.trip, 'trip-1');
            await choose(fr.programsControl.ticketType, 'adult');
        },
        AppProgramCreatePage: async () => {
            await type(fr.programsCreate.startDate, '2026-05-01');
            await type(fr.programsCreate.endDate, '2026-10-01');
        },
    };
    const table: Record<string, [string, string]> = {
        AppBoatCreatePage: ['boats', fr.boatsList.create],
        AppControlBookingCreatePage: ['bookings', fr.programsControlAdmin.createBooking],
        AppProgramCreatePage: ['programs', fr.programsCreate.submit],
        AppTemplateDayCreatePage: ['template_days', fr.templateDaysList.create],
    };
    const cases = createPages.map((form) => ({ ...nameOf(form), form }));

    it.each(cases)('$page leaves without asking once it is saved', async ({ page, form }) => {
        const router = await open(form);
        const { path } = router.currentRoute.value;
        const [name, submit] = table[page!]!;
        const count = collection(name).size;
        await type(form.label, 'Neuf');
        await fill[page!]?.();
        button(submit).click();
        await settleDialogs();

        expect(collection(name).size).toBe(count + 1);
        expect(question()).toBeNull();
        expect(router.currentRoute.value.path).not.toBe(path);
    });

    it.each(cases)('$page keeps what is typed when the device refuses it, and still asks', async ({ page, form }) => {
        const router = await open(form);
        const { path } = router.currentRoute.value;
        const [name, submit] = table[page!]!;
        // The page tells it to staff, and to the console.
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(collection(name), 'insert').mockImplementation(() => {
            throw new Error('Disk full');
        });
        await type(form.label, 'Neuf');
        await fill[page!]?.();
        button(submit).click();
        await settleDialogs();
        expect(router.currentRoute.value.path).toBe(path);
        expect(field(form.label).value).toBe('Neuf');

        router.back();
        await settleDialogs();
        expect(question()).not.toBeNull();
    });
});

it('the page of a new voyage asks for a choice too, and leaves without asking once it is saved', async () => {
    collection('voyages').delete('voyage-1');
    const router = await open({ page: AppControlVoyageCreatePage, label: '' });
    await choose(fr.programsControlAdmin.trip, 'trip-1');
    router.back();
    await settleDialogs();
    await answer(fr.unsavedChanges.keepEditing);

    button(fr.programsControlAdmin.createVoyage).click();
    await settleDialogs();
    expect(question()).toBeNull();
    expect(router.currentRoute.value.name).toBe('control.voyages.edit');
});

it('asks before the next boat takes the place of a changed one', async () => {
    const router = await open(editPages[0]!);
    await type(fr.boatsList.name, 'Canot');
    button(fr.boatsList.nextBoat).click();
    await settleDialogs();
    await answer(fr.unsavedChanges.keepEditing);
    expect(field(fr.boatsList.name).value).toBe('Canot');

    button(fr.boatsList.nextBoat).click();
    await settleDialogs();
    await answer(fr.unsavedChanges.discard);
    expect(router.currentRoute.value.params.boatId).toBe('two');
    expect(field(fr.boatsList.name).value).toBe('Bernache');
});

it('asks once for the two forms of a page', async () => {
    const router = await open({ page: AppProfilePage, label: '' });
    await type(fr.profile.name, 'Luc');
    await type(fr.profile.newPassword, 'nouveau');
    router.back();
    await settleDialogs();
    await answer(fr.unsavedChanges.discard);

    expect(question()).toBeNull();
    expect(router.currentRoute.value.path).toBe('/');
});

it('asks nothing for the changes of a program that is deleted', async () => {
    collection('bookings').delete('booking-1');
    const router = await open({ page: AppProgramEditPage, label: '' });
    await type(fr.programsCreate.name, 'Autre');
    button(fr.programsEdit.delete).click();
    await settleDialogs();
    await confirm();

    expect(collection('programs').size).toBe(0);
    expect(question()).toBeNull();
    expect(router.currentRoute.value.name).toBe('programs.list');
});

it('goes back to the voyages when one is deleted, without asking for its changes or saying that it is missing', async () => {
    const router = await open({ page: AppControlVoyageEditPage, label: '', params: { voyageId: 'voyage-1' } });
    await type(fr.programsControlAdmin.scheduledDeparture, '2026-06-15T10:00');
    const texts: string[] = [];
    const observer = new MutationObserver(() => texts.push(page.text()));
    observer.observe(document.body, { childList: true, subtree: true });
    button(fr.common.delete).click();
    await settleDialogs();
    await confirm();
    observer.disconnect();

    expect(collection('voyages').size).toBe(0);
    expect(question()).toBeNull();
    expect(router.currentRoute.value.name).toBe('control.voyages.list');
    expect(texts.filter((text) => text.includes(fr.programsControlAdmin.voyageNotFound))).toEqual([]);
});

it.each([
    ['a new version is installed', async () => {
        const serviceWorker = Object.assign(new EventTarget(), { controller: {}, getRegistration: async () => undefined, register: async () => ({ update: async () => undefined }) });
        vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { serviceWorker }));
        vi.stubGlobal('isSecureContext', true);
        vi.stubEnv('PROD', true);
        const { registerAppServiceWorker } = await import('../../pwa/register');
        registerAppServiceWorker();
        serviceWorker.dispatchEvent(new Event('controllerchange'));
    }],
    ['a new version replaced a script', async () => {
        const { reloadForMissingChunk } = await import('../../pwa/stale-chunks');
        await reloadForMissingChunk(window.location.href, { isServerAnswering: true });
    }],
])('does not hold the reload of the app when %s', async (_when, reload) => {
    const load = vi.fn();
    vi.stubGlobal('location', { href: window.location.href, reload: load, assign: load });
    await open({ page: AppBoatCreatePage, label: '' });
    await type(fr.boatsList.name, 'Alouette');
    expect(isUnloadHeld()).toBe(true);

    await reload();
    expect(load).toHaveBeenCalledOnce();
    expect(isUnloadHeld()).toBe(false);
});
