import { enableAutoUnmount } from '@vue/test-utils';
import { QSelect } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import AppBoatsPage from '../../pages/AppBoatsPage.vue';
import AppControlAttendancePage from '../../pages/AppControlAttendancePage.vue';
import AppControlBookingEditPage from '../../pages/AppControlBookingEditPage.vue';
import AppControlBookingsPage from '../../pages/AppControlBookingsPage.vue';
import AppControlVoyageCreatePage from '../../pages/AppControlVoyageCreatePage.vue';
import AppControlVoyageEditPage from '../../pages/AppControlVoyageEditPage.vue';
import AppControlVoyagesPage from '../../pages/AppControlVoyagesPage.vue';
import AppGuidesPage from '../../pages/AppGuidesPage.vue';
import AppProductsPage from '../../pages/AppProductsPage.vue';
import AppProgramControlPanelPage from '../../pages/AppProgramControlPanelPage.vue';
import { failedLists } from '../../powersync/failed-lists';
import type { PowerSyncCollectionKey } from '../../powersync/collection-factories';
import en from '../../utilities/locales/en';
import fr from '../../utilities/locales/fr';
import { button, settleDialogs } from '../mocks/dialogs';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: { collections: {} } as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

enableAutoUnmount(afterEach);

type Row = { id: string } & Record<string, unknown>;

const program_id = 'program-1';

/** A trip that is boarding, and one on the water, each with its boat and its guide. */
const ROWS: Partial<Record<PowerSyncCollectionKey, Row[]>> = {
    programs: [{ id: program_id, name: 'Essai', timezone: 'America/Toronto', start_date: '2026-01-01', end_date: '2026-12-31', booking_questions: '[]' }],
    trips: [
        { id: 'boarding', program_id, product_id: 'product-1', scheduled_departure_at: new Date('2026-06-15T15:00:00Z'), ticket_setup: null },
        { id: 'underway', program_id, product_id: 'product-1', scheduled_departure_at: new Date('2026-06-15T14:00:00Z'), ticket_setup: null },
    ],
    products: [{ id: 'product-1', program_id, name: 'Rabaska', capacity: 4, boat_type_id: 'type-1', water_route_id: 'route-1' }],
    boat_types: [{ id: 'type-1', program_id, name: 'Canot' }],
    water_routes: [{ id: 'route-1', program_id, name: 'Boucle', duration_minutes: 60, preparation_minutes: 10 }],
    voyages: [
        { id: 'boarding', program_id, trip_id: 'boarding', water_route_id: 'route-1', status: 'ready', started_at: null },
        { id: 'underway', program_id, trip_id: 'underway', water_route_id: 'route-1', status: 'underway', started_at: '2026-06-15T14:00:00Z' },
    ],
    voyage_boat: ['boarding', 'underway'].map((voyage_id) => ({ id: `boat-of-${voyage_id}`, program_id, voyage_id, boat_id: 'boat-1' })),
    voyage_guide: ['boarding', 'underway'].map((voyage_id) => ({ id: `guide-of-${voyage_id}`, program_id, voyage_id, guide_id: 'guide-1' })),
    boats: [{ id: 'boat-1', program_id, name: 'Le Huard', capacity: 4, boat_type_id: 'type-1', retired_at: null }],
    guides: [{ id: 'guide-1', program_id, name: 'Ariane', retired_at: null }],
    bookings: [{ id: 'booking-1', program_id, trip_id: 'boarding', contact_name: 'Marie', deleted_at: null, confirmation_expires_at: null }],
    booking_tickets: [{ id: 'ticket-1', booking_id: 'booking-1', ticket_type_id: 'adult', name: 'Marie', email: null, released_at: null }],
    ticket_types: [{ id: 'adult', program_id, title: 'Adulte', price_cents: 0 }],
    passengers: [{ id: 'passenger-1', voyage_id: 'underway', name: 'Luc', booking_id: null, booking_ticket_id: null }],
};

const table = (name: PowerSyncCollectionKey) =>
    (mocks.context.collections as Record<string, { value: ReturnType<typeof localCollection<Row>> }>)[name].value;

/** Before the page opens, like at the start of the app. */
function failToLoad(name: PowerSyncCollectionKey): void {
    const { collection, fail } = loadingCollection<Row>([]);
    fail();
    (mocks.context.collections as Record<string, unknown>)[name] = shallowRef(collection);
    failedLists.value = powerSyncContext(mocks.context).failedLists.value = new Set([name]);
}

/** It was only slow: the database answers after all. */
async function loadAfterAll(name: PowerSyncCollectionKey): Promise<void> {
    failedLists.value = powerSyncContext(mocks.context).failedLists.value = new Set();
    (mocks.context.collections as Record<string, { value: unknown }>)[name].value = localCollection(structuredClone(ROWS[name]!));
    await settleDialogs();
}

async function openPage(page: Parameters<typeof mountPage>[0], path: string) {
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/:programId/voyages/:voyageId', component: page },
            { path: '/:programId/control', component: page },
            { path: '/:programId/list', component: page },
            { path: '/:programId/bookings/:bookingId', component: page },
            { path: '/:programId/boats/:boatId', name: 'boats.edit', component: page },
            { path: '/:rest(.*)*', component: { template: '<div />' } },
        ],
    });
    await router.push(path);
    const wrapper = mountPage(page, { router });
    await settleDialogs();

    return Object.assign(() => wrapper.text().replace(/\s+/g, ' '), { wrapper });
}

const openPanel = () => openPage(AppProgramControlPanelPage, `/${program_id}/control?date=2026-06-15`);
const openVoyage = (id: string) => openPage(AppControlVoyageEditPage, `/${program_id}/voyages/${id}`);

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-15T14:30:00Z') });
    mocks.context = {
        activeProgramIdRef: ref(program_id),
        currentUserIdRef: ref('user-1'),
        collections: Object.fromEntries(Object.entries(ROWS).map(([name, rows]) => [name, shallowRef(localCollection(structuredClone(rows)))])),
    };
});

afterEach(() => {
    failedLists.value = new Set();
    vi.useRealTimers();
});

describe('the control panel when a list could not load', () => {
    it.each(['boat_types', 'water_routes', 'voyage_boat', 'voyage_guide', 'boats', 'guides'] as const)(
        'still shows the trips and who is expected without %s',
        async (name) => {
            failToLoad(name);
            const text = await openPanel();

            expect(text()).toContain('Marie');
            expect(text()).toContain('Luc');
            expect(text()).not.toContain(fr.programsControl.tripsNotLoaded);
        },
    );

    it.each([
        ['voyage_boat', fr.programsControl.boatsNotLoaded, 'Ariane'],
        ['boats', fr.programsControl.boatsNotLoaded, 'Ariane'],
        ['voyage_guide', fr.programsControl.guidesNotLoaded, 'Le Huard'],
        ['guides', fr.programsControl.guidesNotLoaded, 'Le Huard'],
    ] as const)('says on the trip that left what it misses without %s', async (name, missing, known) => {
        failToLoad(name);
        const text = await openPanel();

        expect(text()).toContain(missing);
        expect(text()).toContain(known);
    });

    it.each(['trips', 'products', 'voyages', 'passengers', 'bookings', 'booking_tickets'] as const)(
        'says that the trips could not load without %s, rather than wrong seats',
        async (name) => {
            failToLoad(name);
            const text = await openPanel();

            expect(text()).toContain(fr.programsControl.tripsNotLoaded);
            expect(text()).not.toContain(fr.programsControl.emptyDay);
            expect(text()).not.toContain('Marie');
        },
    );

    it('lets a trip leave with its planned boats, which it cannot show', async () => {
        failToLoad('voyage_boat');
        await openPanel();
        document.querySelector<HTMLButtonElement>('#trip-boarding button.bg-primary')!.click();
        await settleDialogs();
        expect(document.querySelector('[role="dialog"]')!.textContent).toContain(fr.programsControl.departWithoutPlannedBoats);

        button(fr.programsControl.confirmDepart).click();
        await settleDialogs();
        // The guide is on the water with the other trip.
        button(fr.programsControl.departAnyway).click();
        await settleDialogs();

        expect(table('voyages').get('boarding')).toMatchObject({ status: 'underway' });
        expect(table('voyage_guide').toArray.map(({ id }) => id).sort()).toEqual(['guide-of-boarding', 'guide-of-underway']);
    });

    it.each(['voyage_boat', 'voyage_guide'] as const)('keeps the planned crew when %s answers while the departure is asked', async (name) => {
        failToLoad(name);
        await openPanel();
        document.querySelector<HTMLButtonElement>('#trip-boarding button.bg-primary')!.click();
        await settleDialogs();
        await loadAfterAll(name);
        expect(document.querySelector('[role="dialog"]')!.textContent).toContain(name === 'voyage_boat' ? 'Le Huard' : 'Ariane');

        button(fr.programsControl.confirmDepart).click();
        await settleDialogs();
        button(fr.programsControl.departAnyway).click();
        await settleDialogs();

        expect(table('voyages').get('boarding')).toMatchObject({ status: 'underway' });
        expect(table(name).toArray.map(({ voyage_id }) => voyage_id).sort()).toEqual(['boarding', 'underway']);
    });
});

describe('a boat that another device assigns while staff are about to depart', () => {
    beforeEach(() => {
        table('boats').insert({ id: 'boat-2', program_id, name: 'Le Colvert', capacity: 4, retired_at: null });
        // Only the trip that is boarding: nothing to ask about the other one.
        table('voyages').update('underway', (draft) => void Object.assign(draft, { status: 'completed' }));
    });
    const assignElsewhere = async () => {
        table('voyage_boat').insert({ id: 'boat-of-other-device', program_id, voyage_id: 'boarding', boat_id: 'boat-2' });
        await settleDialogs();
    };
    const boatsOf = (voyageId: string) =>
        table('voyage_boat').toArray.filter(({ voyage_id }) => voyage_id === voyageId).map(({ boat_id }) => boat_id).sort();
    const removeGuide = async (root: ParentNode) => {
        const chip = [...root.querySelectorAll('.q-chip')].find(({ textContent }) => textContent?.includes('Ariane'));
        chip!.querySelector<HTMLElement>('.q-chip__icon--remove')!.click();
        await settleDialogs();
    };

    it.each([{ changes: 'nothing' }, { changes: 'the guides' }])('stays when they change $changes in the dialog', async ({ changes }) => {
        await openPanel();
        document.querySelector<HTMLButtonElement>('#trip-boarding button.bg-primary')!.click();
        await settleDialogs();
        const dialog = document.querySelector('[role="dialog"]')!;
        if (changes === 'the guides') {
            await removeGuide(dialog);
        }

        await assignElsewhere();
        expect(dialog.textContent).toContain('Le Colvert');
        button(fr.programsControl.confirmDepart).click();
        await settleDialogs();

        expect(table('voyages').get('boarding')).toMatchObject({ status: 'underway' });
        expect(boatsOf('boarding')).toEqual(['boat-1', 'boat-2']);
        expect(table('voyage_guide').has('guide-of-boarding')).toBe(changes === 'nothing');
    });

    it.each([{ changes: 'nothing' }, { changes: 'the guides' }])('stays when they change $changes on the page of the voyage', async ({ changes }) => {
        // The device learns it during the question about the boat on the water.
        table('voyages').update('underway', (draft) => void Object.assign(draft, { status: 'underway' }));
        await openVoyage('boarding');
        if (changes === 'the guides') {
            await removeGuide(document.body);
        }
        button(fr.programsControl.depart).click();
        await settleDialogs();
        await assignElsewhere();
        button(fr.programsControl.departAnyway).click();
        await settleDialogs();

        expect(table('voyages').get('boarding')).toMatchObject({ status: 'underway' });
        expect(boatsOf('boarding')).toEqual(['boat-1', 'boat-2']);
        expect(table('voyage_guide').has('guide-of-boarding')).toBe(changes === 'nothing');
    });
});

describe('the page of a voyage when a list could not load', () => {
    it.each(['trips', 'products', 'boat_types', 'water_routes', 'voyage_boat', 'voyage_guide', 'boats', 'guides', 'passengers'] as const)(
        'shows the rest without %s, and lets the voyage arrive',
        async (name) => {
            failToLoad(name);
            const text = await openVoyage('underway');

            expect(text()).toContain(fr.programsControlAdmin.voyageDetails);
            expect(text().includes('Luc')).toBe(name !== 'passengers');
            button(fr.programsControl.arrive).click();
            await settleDialogs();
            expect(table('voyages').get('underway')).toMatchObject({ status: 'completed' });
        },
    );

    it.each(['trips', 'products', 'voyage_boat', 'voyage_guide', 'passengers', 'boats', 'guides', 'water_routes'] as const)('says what is missing without %s', async (name) => {
        failToLoad(name);
        const text = await openVoyage('boarding');

        expect(text()).toContain(fr.common.notLoaded);
    });

    it('does not say that the trip was deleted when it could not load', async () => {
        failToLoad('trips');
        const text = await openVoyage('boarding');

        expect(text()).toContain(fr.programsControl.tripsNotLoaded);
    });

    it('says that the voyage itself could not load', async () => {
        failToLoad('voyages');
        const text = await openVoyage('underway');

        expect(text()).toContain(fr.programsControlAdmin.voyageNotLoaded);
        expect(text()).not.toContain(fr.programsControlAdmin.voyageNotFound);
    });

    it('saves the rest of the voyage, and leaves the boats that it cannot show', async () => {
        failToLoad('voyage_boat');
        await openVoyage('boarding');
        const planned = document.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
        planned.value = '2026-06-15T11:20';
        planned.dispatchEvent(new Event('input'));
        await settleDialogs();

        button(fr.programsControlAdmin.saveVoyage).click();
        await settleDialogs();

        expect(table('voyages').get('boarding')?.scheduled_departure_at).toBe('2026-06-15T15:20:00.000Z');
    });

    it.each(['voyage_boat', 'voyage_guide'] as const)('keeps the planned crew when %s answers while the departure is asked', async (name) => {
        failToLoad(name);
        await openVoyage('boarding');
        button(fr.programsControl.depart).click();
        await settleDialogs();
        await loadAfterAll(name);

        button(fr.programsControl.departAnyway).click();
        await settleDialogs();

        expect(table('voyages').get('boarding')).toMatchObject({ status: 'underway' });
        expect(table(name).toArray.map(({ voyage_id }) => voyage_id).sort()).toEqual(['boarding', 'underway']);
    });
});

describe('the pages of lists when the details of their rows could not load', () => {
    it.each([
        ['bookings', AppControlBookingsPage, 'list?date=2026-06-15', 'voyages', 'Marie'],
        ['bookings', AppControlBookingsPage, 'list?date=2026-06-15', 'passengers', 'Marie'],
        ['bookings', AppControlBookingsPage, 'list?date=2026-06-15', 'booking_tickets', 'Marie'],
        ['voyages', AppControlVoyagesPage, 'list?all=1', 'boat_types', 'Rabaska'],
        ['voyages', AppControlVoyagesPage, 'list?all=1', 'passengers', 'Rabaska'],
        ['products', AppProductsPage, 'list', 'boat_types', 'Rabaska'],
        ['products', AppProductsPage, 'list', 'water_routes', 'Rabaska'],
        ['boats', AppBoatsPage, 'list', 'boat_types', 'Le Huard'],
    ] as const)('shows the %s', async (_name, page, path, detail, shown) => {
        failToLoad(detail);
        const text = await openPage(page, `/${program_id}/${path}`);

        expect(text()).toContain(shown);
    });
});

describe('a page that has nothing to show, because a list could not load', () => {
    it.each([
        ['voyages', AppControlVoyagesPage, 'list?all=1', 'trips', fr.programsControlAdmin.voyagesEmpty],
        ['bookings', AppControlBookingsPage, 'list?all=1', 'bookings', fr.programsControlAdmin.bookingsEmpty],
        ['attendance', AppControlAttendancePage, 'list', 'passengers', fr.programsAttendance.empty],
        ['guides', AppGuidesPage, 'list', 'guides', fr.guidesList.empty],
    ] as const)('says so in place of the %s', async (_name, page, path, list, empty) => {
        failToLoad(list);
        const text = await openPage(page, `/${program_id}/${path}`);

        expect(text()).toContain(fr.common.notLoaded);
        expect(text()).not.toContain(empty);
    });

    it.each(['trips', 'products', 'voyages', 'passengers', 'bookings', 'booking_tickets'] as const)(
        'says so on the page of a booking, without %s',
        async (name) => {
            failToLoad(name);
            const text = await openPage(AppControlBookingEditPage, `/${program_id}/bookings/booking-1`);

            expect(text()).toContain(fr.programsControlAdmin.bookingNotLoaded);
            expect(text()).not.toContain(fr.programsControlAdmin.bookingNotFound);
        },
    );

    it.each(['boat_types', 'water_routes', 'voyage_boat', 'voyage_guide'] as const)('shows a booking without %s', async (name) => {
        failToLoad(name);
        const text = await openPage(AppControlBookingEditPage, `/${program_id}/bookings/booking-1`);

        expect(text()).toContain('Marie');
        expect(text()).not.toContain(fr.programsControlAdmin.bookingNotLoaded);
    });
});

describe('a new voyage when the assignments could not load', () => {
    beforeEach(() => void table('voyages').delete('boarding'));
    async function openForm() {
        const { wrapper } = await openPage(AppControlVoyageCreatePage, `/${program_id}/list`);
        const choose = async (label: string, value: string | string[]) => {
            wrapper.findAllComponents(QSelect).find((select) => select.props('label') === label)!.vm.$emit('update:modelValue', value);
            await settleDialogs();
        };
        await choose(fr.programsControlAdmin.trip, 'boarding');

        return { choose, notify: vi.spyOn(wrapper.vm.$q, 'notify') };
    }

    it.each(['voyage_boat', 'voyage_guide'] as const)('is created without a boat or a guide, without %s', async (name) => {
        failToLoad(name);
        await openForm();

        button(fr.programsControlAdmin.createVoyage).click();
        await settleDialogs();

        expect(table('voyages').get('boarding')).toMatchObject({ trip_id: 'boarding', status: 'ready' });
    });

    it('is refused with a boat that would be lost, and says to reload', async () => {
        failToLoad('voyage_boat');
        const { choose, notify } = await openForm();
        await choose(fr.programsControl.selectBoats, ['boat-1']);

        button(fr.programsControlAdmin.createVoyage).click();
        await settleDialogs();

        expect(table('voyages').has('boarding')).toBe(false);
        expect(notify.mock.lastCall?.[0]).toMatchObject({ message: en.sync.dataNeedsReload });
    });
});
