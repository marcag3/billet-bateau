import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { QLayout, QPageContainer, Quasar } from 'quasar';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { h, ref, shallowRef } from 'vue';
import { createI18n } from 'vue-i18n';
import AppControlBookingCreatePage from '../../pages/AppControlBookingCreatePage.vue';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { programId: 'program-1' }, query: {} }),
    useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => mocks.context,
}));
vi.mock('../../composables/useBookingAdminCrud', () => ({
    useBookingAdminCrud: () => ({ addWalkInBooking: vi.fn() }),
}));

enableAutoUnmount(afterEach);

async function openPage(questions: string[], rows: Record<string, (Record<string, unknown> & { id: string })[]> = {}) {
    const programs = localCollection([
        { id: 'program-1', timezone: 'America/Toronto', booking_questions: JSON.stringify(questions) },
    ]);
    const collectionOf = (name: string) => shallowRef(localCollection(rows[name] ?? []));
    mocks.context = {
        activeProgramIdRef: ref('program-1'),
        collections: {
            programs: shallowRef(programs),
            trips: collectionOf('trips'),
            products: collectionOf('products'),
            boat_types: collectionOf('boat_types'),
            water_routes: collectionOf('water_routes'),
            voyages: collectionOf('voyages'),
            ticket_types: collectionOf('ticket_types'),
        },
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
        answer: (question: string) => wrapper.get<HTMLInputElement>(`input[aria-label="${question}"]`),
        syncQuestions: async (next: string[]) => {
            programs.update('program-1', (program) => {
                program.booking_questions = JSON.stringify(next);
            });
            await flushPromises();
        },
    };
}

describe('AppControlBookingCreatePage', () => {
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
        const program = { program_id: 'program-1' };
        const setup = { policy: 'custom', allowed_ticket_type_ids: ['child'], min_per_booking: 1 };
        const { wrapper } = await openPage([], {
            products: [{ ...program, id: 'product-1', name: 'Rabaska', capacity: 6 }],
            trips: [
                {
                    ...program,
                    id: 'trip-1',
                    product_id: 'product-1',
                    scheduled_departure_at: '2026-06-15T15:00:00Z',
                    ticket_setup: JSON.stringify(setup),
                },
            ],
            ticket_types: [{ ...program, id: 'adult', title: 'Adulte' }],
        });
        const choose = async (label: string, value: string) => {
            wrapper
                .findAllComponents({ name: 'QSelect' })
                .find((select) => select.props('label') === label)
                ?.vm.$emit('update:modelValue', value);
            await flushPromises();
        };

        await choose('Sortie', 'trip-1');
        await choose('Type de billet', 'adult');
        await wrapper.get('input[aria-label="Nom du contact"]').setValue('Sam');

        expect(wrapper.text()).toContain('Type de billet non permis : Adulte.');
        await vi.waitFor(() =>
            expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(false),
        );
    });
});
