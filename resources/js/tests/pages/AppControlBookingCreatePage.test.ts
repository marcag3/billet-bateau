import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { QLayout, QPageContainer, Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h, ref, shallowRef } from 'vue';
import { createI18n } from 'vue-i18n';
import AppControlBookingCreatePage from '../../pages/AppControlBookingCreatePage.vue';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown>, push: vi.fn(), notify: vi.fn() }));

vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { programId: 'program-1' }, query: {} }),
    useRouter: () => ({ push: mocks.push }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => mocks.context,
}));
vi.mock('../../powersync/write-together', async () => ({
    writeTogether: (await import('../mocks/write-together')).writeTogetherInMemory,
}));
vi.mock('quasar', async (importOriginal) => {
    const quasar = await importOriginal<typeof import('quasar')>();
    return { ...quasar, useQuasar: () => ({ ...quasar.useQuasar(), notify: mocks.notify }) };
});

enableAutoUnmount(afterEach);

const program = { program_id: 'program-1' };
const TRIP_ROWS = {
    products: [{ ...program, id: 'product-1', name: 'Rabaska', capacity: 6 }],
    trips: [
        { ...program, id: 'trip-1', product_id: 'product-1', scheduled_departure_at: '2026-06-15T15:00:00Z' },
    ],
    ticket_types: [{ ...program, id: 'adult', title: 'Adulte' }],
};

async function openPage(questions: string[], rows: Record<string, (Record<string, unknown> & { id: string })[]> = {}) {
    const programs = localCollection([
        { id: 'program-1', timezone: 'America/Toronto', booking_questions: JSON.stringify(questions) },
    ]);
    const collectionOf = (name: string) => shallowRef(localCollection(rows[name] ?? []));
    const collections = {
        programs: shallowRef(programs),
        trips: collectionOf('trips'),
        products: collectionOf('products'),
        boat_types: collectionOf('boat_types'),
        water_routes: collectionOf('water_routes'),
        voyages: collectionOf('voyages'),
        ticket_types: collectionOf('ticket_types'),
        bookings: collectionOf('bookings'),
        booking_tickets: collectionOf('booking_tickets'),
    };
    mocks.context = {
        activeProgramIdRef: ref('program-1'),
        powerSyncDbRef: shallowRef({}),
        refreshOutboxSnapshot: vi.fn(),
        collections,
    };
    const wrapper = mount(
        { render: () => h(QLayout, () => h(QPageContainer, () => h(AppControlBookingCreatePage))) },
        {
            global: {
                plugins: [
                    [Quasar, quasarOptions],
                    createI18n({ legacy: false, locale: 'fr', messages: { fr } }),
                ],
                stubs: { RouterLink: true },
            },
        },
    );
    await flushPromises();

    return {
        wrapper,
        collections,
        choose: async (label: string, value: string) => {
            wrapper
                .findAllComponents({ name: 'QSelect' })
                .find((select) => select.props('label') === label)
                ?.vm.$emit('update:modelValue', value);
            await flushPromises();
        },
        answer: (question: string) => wrapper.get<HTMLInputElement>(`input[aria-label="${question}"]`),
        syncQuestions: async (next: string[]) => {
            programs.update('program-1', (program) => {
                program.booking_questions = JSON.stringify(next);
            });
            await flushPromises();
        },
    };
}

/** A page where everything is filled. */
async function openFilledPage() {
    const page = await openPage([], TRIP_ROWS);
    await page.choose('Sortie', 'trip-1');
    await page.choose('Type de billet', 'adult');
    await page.wrapper.get('input[aria-label="Nom du contact"]').setValue('Sam');

    return {
        ...page,
        submit: () => page.wrapper.get('form').trigger('submit'),
    };
}

const notices = () => mocks.notify.mock.calls.map(([{ type, message }]) => [type, message]);

describe('AppControlBookingCreatePage', () => {
    beforeEach(() => {
        mocks.push.mockReset();
        mocks.notify.mockReset();
    });

    it('creates the booking with one notice, then opens its sheet', async () => {
        const { collections, submit } = await openFilledPage();

        await submit();
        await vi.waitFor(() => expect(mocks.push).toHaveBeenCalled());

        const [booking] = collections.bookings.value.toArray;
        expect(booking).toMatchObject({ trip_id: 'trip-1', contact_name: 'Sam' });
        expect(collections.booking_tickets.value.toArray).toMatchObject([
            { booking_id: booking.id, ticket_type_id: 'adult', name: 'Sam' },
        ]);
        expect(notices()).toEqual([['positive', 'Réservation créée.']]);
        expect(mocks.push).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                name: 'control.bookings.edit',
                params: expect.objectContaining({ bookingId: booking.id }),
            }),
        );
    });

    it.each(['bookings', 'booking_tickets'] as const)(
        'shows only the error when the write of %s fails, and a second try makes a single booking',
        async (name) => {
            const { wrapper, collections, submit } = await openFilledPage();
            const insert = vi.spyOn(collections[name].value, 'insert').mockImplementation(() => {
                throw new Error('Disque plein.');
            });

            await submit();

            await vi.waitFor(() => expect(notices()).toEqual([['negative', 'Disque plein.']]));
            await flushPromises();
            expect(mocks.push).not.toHaveBeenCalled();
            expect(collections.bookings.value.toArray).toEqual([]);
            expect(wrapper.get<HTMLInputElement>('input[aria-label="Nom du contact"]').element.value).toBe('Sam');

            insert.mockRestore();
            await submit();
            await vi.waitFor(() => expect(mocks.push).toHaveBeenCalled());

            expect(collections.bookings.value.toArray).toHaveLength(1);
            expect(collections.booking_tickets.value.toArray).toHaveLength(1);
        },
    );

    it('does not create the booking again when its sheet does not open', async () => {
        const { wrapper, collections, submit } = await openFilledPage();
        mocks.push.mockRejectedValue(new Error('Failed to fetch dynamically imported module'));
        vi.spyOn(console, 'error').mockImplementation(() => {});

        await submit();
        await vi.waitFor(() => expect(mocks.push).toHaveBeenCalled());
        await flushPromises();
        await submit();
        await vi.waitFor(() => expect(wrapper.text()).toContain('Sélectionnez une sortie.'));

        expect(notices()).toEqual([['positive', 'Réservation créée.']]);
        expect(collections.bookings.value.toArray).toHaveLength(1);
    });

    it('keeps each answer with its question when a sync changes the questions', async () => {
        const { answer, syncQuestions } = await openPage(['Allergies ?', 'Savez-vous nager ?']);
        await answer('Allergies ?').setValue('Noix');
        await answer('Savez-vous nager ?').setValue('Oui');

        await syncQuestions(['Savez-vous nager ?', 'Langue ?', 'Allergies ?']);

        expect(answer('Allergies ?').element.value).toBe('Noix');
        expect(answer('Savez-vous nager ?').element.value).toBe('Oui');
        expect(answer('Langue ?').element.value).toBe('');
    });

    it('warns about a type that the trip does not allow, and still lets staff create the booking', async () => {
        const setup = { policy: 'custom', allowed_ticket_type_ids: ['child'], min_per_booking: 1 };
        const { wrapper, choose } = await openPage([], {
            ...TRIP_ROWS,
            trips: [{ ...TRIP_ROWS.trips[0], ticket_setup: JSON.stringify(setup) }],
        });
        await choose('Sortie', 'trip-1');
        await choose('Type de billet', 'adult');
        await wrapper.get('input[aria-label="Nom du contact"]').setValue('Sam');

        expect(wrapper.text()).toContain('Type de billet non permis : Adulte.');
        await vi.waitFor(() =>
            expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(false),
        );
    });
});
