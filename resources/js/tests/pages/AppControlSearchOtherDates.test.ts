import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef, type Component } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import AppControlBookingsPage from '../../pages/AppControlBookingsPage.vue';
import AppControlVoyagesPage from '../../pages/AppControlVoyagesPage.vue';
import * as departureQueries from '../../powersync/departure-queries';
import { localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

vi.mock('../../powersync/departure-queries', { spy: true });
const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext(mocks.context),
}));

/** One booking and one voyage of the same name. Today is December 24. */
type Departure = { name: string; day: string | null; isCancelled?: boolean; isCheckedIn?: boolean; status?: string; phone?: string };

const TODAY = '2026-12-24';
const TOMORROW = '2026-12-25';

enableAutoUnmount(afterEach);
beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(`${TODAY}T17:00:00Z`);
});
afterEach(() => {
    vi.useRealTimers();
});

async function openPage(page: Component, departures: Departure[]) {
    const program_id = 'program-1';
    const collection = (rows: { id: string; [column: string]: unknown }[] = []) => shallowRef(localCollection(rows));
    const rows = departures.map((departure, index) => ({ ...departure, id: String(index) }));

    mocks.context = {
        activeProgramIdRef: ref(program_id),
        collections: {
            programs: collection([{ id: program_id, timezone: 'America/Toronto', booking_questions: '[]' }]),
            products: collection(rows.map(({ id, name }) => ({ id, name }))),
            trips: collection(
                rows.map(({ id, day }) => ({
                    id,
                    program_id,
                    product_id: id,
                    scheduled_departure_at: day && new Date(`${day}T20:00:00Z`),
                })),
            ),
            voyages: collection(rows.map(({ id, status = 'ready' }) => ({ id, program_id, trip_id: id, status }))),
            bookings: collection(
                rows.map(({ id, name, isCancelled, phone }) => ({
                    id,
                    program_id,
                    trip_id: id,
                    contact_name: name,
                    contact_phone: phone ?? null,
                    deleted_at: isCancelled ? `${TODAY}T10:00:00Z` : null,
                })),
            ),
            passengers: collection(
                rows.filter(({ isCheckedIn }) => isCheckedIn).map(({ id }) => ({ id, booking_id: id })),
            ),
            booking_tickets: collection(),
            boat_types: collection(),
            water_routes: collection(),
        },
    };

    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/:programId', component: {} },
            { path: '/:programId/voyage', name: 'control.voyages.create', component: {} },
            { path: '/:programId/booking', name: 'control.bookings.create', component: {} },
        ],
    });
    await router.push('/program-1');

    const wrapper = mountPage(page, {
        router,
        stubs: { AppControlBookingEditDialog: true, AppControlVoyageEditDialog: true },
    });
    await flushPromises();

    const table = () => wrapper.getComponent({ name: 'AppControlAdminTable' });

    return {
        names: () => wrapper.findAll('tbody tr td:first-child, tbody tr td:nth-child(2)')
            .map((cell) => cell.text())
            .filter((text) => departures.some(({ name }) => name === text)),
        emptyText: () => wrapper.find('.q-table__bottom--nodata').text(),
        query: () => router.currentRoute.value.query,
        openedId: (dialog: string) => {
            const { open, bookingId, voyageId } = wrapper.getComponent({ name: dialog }).props();
            return open ? (bookingId ?? voyageId) : null;
        },
        search: async (text: string) => {
            table().vm.$emit('update:search', text);
            await flushPromises();
        },
        filter: async (value: string[]) => {
            table().getComponent({ name: 'QSelect' }).vm.$emit('update:modelValue', value);
            await flushPromises();
        },
        click: async (label: string) => {
            const button = wrapper.findAll('.q-table__bottom--nodata button').find((item) => item.text().includes(label));
            await button!.trigger('click');
            await flushPromises();
        },
    };
}

describe.each([
    {
        page: AppControlBookingsPage,
        dialog: 'AppControlBookingEditDialog',
        one: '1 réservation trouvée : à une autre date',
        several: '3 réservations trouvées : à d\'autres dates',
        nowhere: 'Aucune réservation trouvée, toutes dates confondues, annulées comprises.',
    },
    {
        page: AppControlVoyagesPage,
        dialog: 'AppControlVoyageEditDialog',
        one: '1 voyage trouvé : à une autre date',
        several: '3 voyages trouvés : à d\'autres dates',
        nowhere: 'Aucun voyage trouvé, toutes dates confondues.',
    },
])('search of $dialog', ({ page, dialog, one, several, nowhere }) => {
    it('opens the only match of another day in one click, without touching the filters', async () => {
        const { search, emptyText, click, openedId, query } = await openPage(page, [
            { name: 'Alex', day: TODAY },
            { name: 'Hélène', day: TOMORROW },
        ]);

        await search('helene');
        expect(emptyText()).toContain(one);
        expect(emptyText()).toContain('Hélène, 25 déc. 2026');

        await click('Ouvrir');
        expect(openedId(dialog)).toBe('1');
        expect(query()).toEqual({});
    });

    it('shows several matches, puts the focus on the next departure, and returns to the day with the search', async () => {
        const { search, emptyText, click, names, query } = await openPage(page, [
            { name: 'Alex', day: TODAY },
            { name: 'Julie passée', day: '2026-07-01' },
            { name: 'Julie prochaine', day: TOMORROW },
            { name: 'Julie plus tard', day: '2027-02-01' },
        ]);

        await search('julie');
        expect(emptyText()).toContain(several);

        await click('Afficher');
        expect(names()).toEqual(['Julie passée', 'Julie prochaine', 'Julie plus tard']);
        expect(query()).toEqual({ allDates: '1' });
        expect(document.activeElement?.getAttribute('aria-label')).toContain('Julie prochaine');

        await search('');
        expect(names()).toEqual(['Alex']);
        expect(query()).toEqual({});
    });

    it('says that every date was searched when nothing matches', async () => {
        const { search, emptyText } = await openPage(page, [{ name: 'Alex', day: TOMORROW }]);

        await search('zzz');
        expect(emptyText()).toContain(nowhere);
    });
});

it.each([AppControlBookingsPage, AppControlVoyagesPage])('reaches the next departure on the page of the table that holds it', async (page) => {
    const past = Array.from({ length: 30 }, (_, index) => ({ name: `Julie ${index}`, day: '2026-07-01' }));
    const { search, click, names } = await openPage(page, [
        ...past,
        { name: 'Julie prochaine', day: TOMORROW },
        { name: 'Alex', day: TODAY },
    ]);

    await search('julie');
    await click('Afficher');

    expect(names()).toHaveLength(6);
    expect(document.activeElement?.getAttribute('aria-label')).toContain('Julie prochaine');
});

describe.each([
    { title: 'bookings', page: AppControlBookingsPage },
    { title: 'voyages', page: AppControlVoyagesPage },
])('what the page of the $title reads', ({ page }) => {
    it('is the chosen day, even for a search that finds someone there', async () => {
        const { voyagesLeaving } = vi.mocked(departureQueries);
        voyagesLeaving.mockClear();
        const { search, names } = await openPage(page, [
            { name: 'Alex', day: TODAY },
            { name: 'Alexandra', day: TOMORROW },
        ]);

        await search('alex');
        expect(names()).toEqual(['Alex']);
        expect(new Set(voyagesLeaving.mock.calls.map(([, , , range]) => JSON.stringify(range)))).toEqual(
            new Set([JSON.stringify({ from: '2026-12-24T05:00:00.000Z', to: '2026-12-25T05:00:00.000Z' })]),
        );
    });
});

describe('matches that a filter hides', () => {
    it('finds a booking without a departure', async () => {
        const { search, emptyText } = await openPage(AppControlBookingsPage, [{ name: 'Julie', day: null }]);

        await search('julie');
        expect(emptyText()).toContain('1 réservation trouvée : à une autre date');
    });

    it('finds the guest of another day by a phone number typed with separators', async () => {
        const { search, emptyText } = await openPage(AppControlBookingsPage, [
            { name: 'Julie', day: TOMORROW, phone: '+15145550100' },
        ]);

        await search('514 555-0100');
        expect(emptyText()).toContain('Julie, 25 déc. 2026');
    });

    it('finds a cancelled booking of another day', async () => {
        const { search, emptyText, click, names } = await openPage(AppControlBookingsPage, [
            { name: 'Julie A', day: TOMORROW, isCancelled: true },
            { name: 'Julie B', day: TOMORROW, isCancelled: true },
        ]);

        await search('julie');
        expect(emptyText()).toContain('2 réservations trouvées : à d\'autres dates, annulées');

        await click('Afficher');
        expect(names()).toEqual(['Julie A', 'Julie B']);
    });

    it('offers apart the match of another day and the cancelled one of this day', async () => {
        const { search, emptyText } = await openPage(AppControlBookingsPage, [
            { name: 'Julie A', day: TODAY, isCancelled: true },
            { name: 'Julie B', day: TOMORROW },
        ]);

        await search('julie');
        expect(emptyText()).toContain('1 réservation trouvée : à une autre date');
        expect(emptyText()).toContain('1 réservation trouvée : annulée');
    });

    it('puts back the check-in filter once the search is cleared', async () => {
        const { search, filter, emptyText, click, names } = await openPage(AppControlBookingsPage, [
            { name: 'Alex', day: TODAY },
            { name: 'Julie A', day: TODAY, isCheckedIn: true },
            { name: 'Julie B', day: TODAY, isCheckedIn: true },
        ]);

        await filter(['not_checked_in']);
        await search('julie');
        expect(emptyText()).toContain('2 réservations trouvées : masquées par le filtre « Embarquement »');

        await click('Afficher');
        expect(names()).toEqual(['Julie A', 'Julie B']);

        await search('');
        expect(names()).toEqual(['Alex']);
    });

    it('finds the voyages that the status filter hides', async () => {
        const { search, filter, emptyText } = await openPage(AppControlVoyagesPage, [
            { name: 'Rabaska', day: TODAY, status: 'completed' },
        ]);

        await filter(['ready']);
        await search('rabaska');
        expect(emptyText()).toContain('1 voyage trouvé : masqué par le filtre « Statut »');
    });
});
