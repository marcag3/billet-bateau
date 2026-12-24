import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createCollection, localOnlyCollectionOptions } from '@tanstack/db';
import { QLayout, QPageContainer, Quasar } from 'quasar';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { h, ref, shallowRef } from 'vue';
import { createI18n } from 'vue-i18n';
import AppControlBookingCreatePage from '../../pages/AppControlBookingCreatePage.vue';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';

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

function collectionOf(rows: Record<string, unknown>[]) {
    return createCollection(
        localOnlyCollectionOptions({
            getKey: (row: Record<string, unknown>) => String(row.id),
            initialData: rows,
        }),
    );
}

async function openPage(questions: string[]) {
    const programs = collectionOf([
        { id: 'program-1', timezone: 'America/Toronto', booking_questions: JSON.stringify(questions) },
    ]);
    const empty = () => shallowRef(collectionOf([]));
    mocks.context = {
        activeProgramIdRef: ref('program-1'),
        collections: {
            programs: shallowRef(programs),
            trips: empty(),
            products: empty(),
            boat_types: empty(),
            water_routes: empty(),
            voyages: empty(),
            ticket_types: empty(),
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
});
