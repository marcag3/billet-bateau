import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { QLayout, QPageContainer, Quasar, Screen } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h, ref, shallowRef } from 'vue';
import { createI18n } from 'vue-i18n';
import { createCollection } from '@tanstack/db';
import AppControlBookingsPage from '../../pages/AppControlBookingsPage.vue';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { programId: 'program-1' }, query: { allDates: '1' } }),
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => mocks.context }));

enableAutoUnmount(afterEach);

type Row = Record<string, unknown>;

const TABLES = [
    ...['programs', 'products', 'trips', 'voyages', 'bookings', 'booking_tickets', 'passengers', 'check_ins'],
    ...['boat_types', 'water_routes'],
];
const LEFT = 'Le bateau est parti : la réservation ne peut plus être annulée.';
const ON_BOARD = "Annulez l'embarquement pour annuler la réservation.";

const table = (name: string) =>
    (mocks.context.collections as Record<string, { value: ReturnType<typeof localCollection<Row>> }>)[name].value;

function useData(rows: Record<string, Row[]> = {}, overrides: Record<string, unknown> = {}): void {
    const program_id = 'program-1';
    const data: Record<string, Row[]> = {
        programs: [{ id: program_id, timezone: 'America/Toronto', booking_questions: null }],
        products: [{ id: 'product-1', name: 'Rabaska' }],
        trips: [{ id: 'trip-1', program_id, product_id: 'product-1', scheduled_departure_at: '2026-06-15T15:00:00Z' }],
        voyages: [{ id: 'trip-1', program_id, trip_id: 'trip-1', status: 'ready' }],
        bookings: [
            { id: 'b1', program_id, trip_id: 'trip-1', contact_name: 'Marie', contact_email: null, deleted_at: null },
        ],
        booking_tickets: [{ id: 't1', booking_id: 'b1' }],
        ...rows,
    };
    mocks.context = {
        activeProgramIdRef: ref(program_id),
        refreshOutboxSnapshot: vi.fn(),
        collections: {
            ...Object.fromEntries(TABLES.map((name) => [name, shallowRef(localCollection(data[name] ?? []))])),
            ...overrides,
        },
    };
}

async function settle(): Promise<void> {
    await flushPromises();
    await vi.advanceTimersByTimeAsync(400);
    await flushPromises();
}

async function openPage({ isPhone = false } = {}) {
    Screen.lt.sm = isPhone;
    const wrapper = mount(
        { render: () => h(QLayout, () => h(QPageContainer, () => h(AppControlBookingsPage))) },
        {
            attachTo: document.body,
            global: {
                plugins: [[Quasar, quasarOptions], createI18n({ legacy: false, locale: 'fr', messages: { fr } })],
                stubs: { RouterLink: true, AppControlBookingEditDialog: true },
            },
        },
    );
    await settle();
    return {
        text: () => wrapper.get(isPhone ? 'article' : 'tbody tr').text(),
        cancel: () => document.querySelector<HTMLElement>('button[aria-label^="Annuler : Marie"]'),
    };
}

const question = () => document.querySelector<HTMLElement>('[role="alertdialog"]');

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-15T14:50:00Z') });
    useData();
});

afterEach(() => {
    vi.useRealTimers();
    Screen.lt.sm = false;
});

describe.each([{ isPhone: false }, { isPhone: true }])('cancelling from the bookings page (phone: $isPhone)', (size) => {
    const voyage = (status: string) => ({
        voyages: [{ id: 'trip-1', program_id: 'program-1', trip_id: 'trip-1', status }],
    });

    it.each<[string, Record<string, Row[]>, string | null]>([
        ['still expected', {}, null],
        ['without a departure yet', { voyages: [] }, null],
        ['absent, on the water', voyage('underway'), LEFT],
        ['absent, back', voyage('completed'), LEFT],
        ['on board', { passengers: [{ id: 'p1', booking_id: 'b1', voyage_id: 'trip-1' }] }, ON_BOARD],
        // Left behind by an old removal: nobody is on board, and staff have no check-in to undo.
        ['with a check-in alone', { check_ins: [{ id: 'b1', booking_id: 'b1', voyage_id: 'trip-1' }] }, null],
    ])('%s', async (_state, rows, reason) => {
        useData(rows);
        const { text, cancel } = await openPage(size);

        expect(cancel() !== null).toBe(reason === null);
        for (const other of [LEFT, ON_BOARD]) {
            expect(text().includes(other)).toBe(other === reason);
        }
    });

    it('offers nothing before it knows whether the trip left', async () => {
        const loading = createCollection<Row, string>({
            getKey: (row) => String(row.id),
            sync: { sync: () => {} },
        });
        useData({}, { voyages: shallowRef(loading) });
        const { text, cancel } = await openPage(size);

        expect(text()).toContain('Marie');
        expect(cancel()).toBeNull();
        expect(text()).not.toContain(LEFT);
    });

    it('cancels nothing when the trip left while the question was open, and keeps the focus on the row', async () => {
        const { cancel, text } = await openPage(size);
        cancel()?.focus();
        cancel()?.click();
        await settle();
        table('voyages').update('trip-1', (row) => void (row.status = 'underway'));
        await settle();
        [...(question()?.querySelectorAll('button') ?? [])].at(-1)?.click();
        await settle();

        expect(table('bookings').get('b1')?.deleted_at).toBeNull();
        expect(text()).toContain(LEFT);
        expect([...document.querySelectorAll('.q-notification__message')].map((notice) => notice.textContent)).toContain(LEFT);
        expect((document.activeElement as HTMLElement).dataset.rowId).toBe('b1');
    });
});
