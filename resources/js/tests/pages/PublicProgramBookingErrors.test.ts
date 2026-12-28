import * as Sentry from '@sentry/vue';
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import PublicProgramDetailPage from '../../pages/PublicProgramDetailPage.vue';
import { quasarOptions } from '../../quasar.options';
import { JsonRequestError } from '../../services/http.client';
import en from '../../utilities/locales/en';
import fr from '../../utilities/locales/fr';
import { keepPublicBooking } from '../../utilities/public-booking-storage';

const mocks = vi.hoisted(() => ({ fetchPublicJson: vi.fn(), postPublicJson: vi.fn() }));

vi.mock('@sentry/vue', () => ({ captureException: vi.fn() }));
vi.mock('../../services/publicApi', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../services/publicApi')>()),
    ...mocks,
}));

enableAutoUnmount(afterEach);

const QUESTION = 'Avez-vous des allergies ?';
const CONTACT = {
    contact_name: 'Julie',
    contact_email: 'julie@example.com',
    contact_phone: '514 555-0100',
    country: 'CA',
};
const NO_CONTACT = { contact_name: '', contact_email: '', contact_phone: '', country: 'CA' };
const CONTACT_ERRORS = ['Le nom du contact est requis.', 'Le courriel est requis.', 'Cette réponse est requise.'];

const adult = {
    id: 'adult',
    title: 'Adulte',
    price_cents: 2500,
    is_pay_what_you_can: false,
    min_per_purchase: 1,
    max_per_purchase: null,
    depends_on_ticket_type_id: null,
    max_per_reference_ticket: null,
};

let i18n = createTestI18n();

function createTestI18n() {
    return createI18n({ legacy: false, locale: 'fr', messages: { en, fr } });
}

async function openStep(step: 2 | 3, kept: { contact?: typeof CONTACT; answer?: string; adults?: number } = {}) {
    keepPublicBooking('program-1', {
        tripId: 'trip-1',
        ticketQuantities: { adult: kept.adults ?? (step === 3 ? 1 : 0) },
        contact: kept.contact ?? NO_CONTACT,
        answers: { [QUESTION]: kept.answer ?? '' },
        bookings: [],
    });
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/programs/:identifier', component: PublicProgramDetailPage }],
    });
    await router.push(`/programs/program-1?trip=trip-1&step=${step}`);
    const wrapper = mount(PublicProgramDetailPage, {
        props: { identifier: 'program-1' },
        attachTo: document.body,
        global: {
            plugins: [
                [Quasar, quasarOptions],
                i18n,
                router,
            ],
            stubs: { QPage: { template: '<main class="q-page"><slot /></main>' } },
        },
    });
    await flushPromises();
    return wrapper;
}

const errorsOf = (wrapper: VueWrapper) => wrapper.findAll('.q-field [role="alert"]').map((error) => error.text());
const focusedLabel = () => document.activeElement?.getAttribute('aria-label');

async function press(wrapper: VueWrapper, label: string): Promise<void> {
    await wrapper.findAll('button').find((button) => button.text() === label)!.trigger('click');
    await flushPromises();
}

/** Waits for the validation, which takes a few ticks. */
async function book(wrapper: VueWrapper): Promise<void> {
    await press(wrapper, 'Réserver');
    await vi.waitFor(() => expect(wrapper.find('form [aria-disabled="true"]').exists()).toBe(false));
    await flushPromises();
}

describe('errors of a public booking', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        i18n = createTestI18n();
        sessionStorage.clear();
        vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
        mocks.fetchPublicJson.mockImplementation(async (path: string) => ({
            data: path.endsWith('/booking-options')
                ? {
                      trips: [
                          {
                              id: 'trip-1',
                              scheduled_departure_at: '2026-02-01T10:00:00Z',
                              capacity: 10,
                              remaining_capacity: 10,
                              product_id: 'product-1',
                              product_name: 'Rabaska',
                              ticket_constraints: null,
                          },
                      ],
                      ticket_types: [adult],
                      booking_questions: [QUESTION],
                  }
                : { id: 'program-1', name: 'Program One' },
        }));
    });

    it('says why the tickets are refused, only once the guest continues, and goes on when fixed', async () => {
        const wrapper = await openStep(2);
        expect(wrapper.text()).not.toContain('Sélectionnez au moins un billet.');

        await press(wrapper, 'Continuer');
        expect(wrapper.text()).toContain('Sélectionnez au moins un billet.');
        expect(focusedLabel()).toBe('Quantité, Adulte');

        await wrapper.get('[aria-label="Ajouter un billet Adulte"]').trigger('click');
        expect(wrapper.text()).not.toContain('Sélectionnez au moins un billet.');
        await press(wrapper, 'Continuer');
        expect(wrapper.find('[aria-label="Nom du contact"]').exists()).toBe(true);
    });

    it('says before any click what is required', async () => {
        const wrapper = await openStep(3);

        expect(errorsOf(wrapper)).toEqual([]);
        expect(wrapper.text()).toContain('Tous les champs sont obligatoires, sauf le téléphone.');
        expect(wrapper.text()).toContain('Réponse obligatoire');
        expect(wrapper.findAll('[aria-required="true"]').map((field) => field.attributes('aria-label'))).toEqual([
            'Nom du contact',
            'Courriel du contact',
            'Pays',
            QUESTION,
        ]);
        expect(wrapper.find('[aria-label="Téléphone (facultatif)"]').exists()).toBe(true);
    });

    it('shows every error of an empty form, with the focus on the first', async () => {
        const wrapper = await openStep(3);

        await book(wrapper);

        expect(errorsOf(wrapper)).toEqual(CONTACT_ERRORS);
        expect(focusedLabel()).toBe('Nom du contact');
        expect(mocks.postPublicJson).not.toHaveBeenCalled();
    });

    it('asks for the answer when only it is missing', async () => {
        const wrapper = await openStep(3, { contact: CONTACT });

        await book(wrapper);

        expect(errorsOf(wrapper)).toEqual(['Cette réponse est requise.']);
        expect(focusedLabel()).toBe(QUESTION);
        expect(mocks.postPublicJson).not.toHaveBeenCalled();
    });

    it('keeps an answer that is too long on screen, and says the limit until it is shorter', async () => {
        const wrapper = await openStep(3, { contact: CONTACT });
        const answer = wrapper.get<HTMLInputElement>(`[aria-label="${QUESTION}"]`);

        await answer.setValue('é'.repeat(256));
        expect(errorsOf(wrapper)).toEqual(['Trop long : 255 caractères au maximum.']);
        await book(wrapper);
        expect(answer.element.value).toBe('é'.repeat(256));
        expect(focusedLabel()).toBe(QUESTION);
        expect(mocks.postPublicJson).not.toHaveBeenCalled();

        // The server counts an emoji as one character, after it has taken the outer spaces off.
        await answer.setValue(` ${'⛵'.repeat(255)} `);
        expect(errorsOf(wrapper)).toEqual([]);
        await book(wrapper);
        expect(mocks.postPublicJson).toHaveBeenCalledExactlyOnceWith(
            expect.any(String),
            expect.objectContaining({ custom_answers: ['⛵'.repeat(255)] }),
        );
    });

    it('shows that a phone number kept from before is too short, and nothing about the empty fields', async () => {
        const wrapper = await openStep(3, { contact: { ...NO_CONTACT, contact_phone: '123' } });

        await vi.waitFor(() => expect(errorsOf(wrapper)).toEqual(["Entrez 10 chiffres, ou + et l'indicatif du pays."]));
    });

    it('words the errors again when the guest changes the language', async () => {
        const wrapper = await openStep(3);
        await book(wrapper);

        i18n.global.locale.value = 'en';

        await vi.waitFor(() =>
            expect(errorsOf(wrapper)).toEqual([
                'Contact name is required.',
                'Email is required.',
                'This answer is required.',
            ]),
        );
    });

    it('sends a double click once', async () => {
        const wrapper = await openStep(3, { contact: CONTACT, answer: 'Non' });
        mocks.postPublicJson.mockReturnValue(new Promise(() => undefined));

        const form = wrapper.get('form');
        void form.trigger('submit');
        void form.trigger('submit');

        await vi.waitFor(() => expect(mocks.postPublicJson).toHaveBeenCalled());
        await flushPromises();
        expect(mocks.postPublicJson).toHaveBeenCalledTimes(1);
    });

    it('shows a refusal of the server at its field, until the field changes', async () => {
        const wrapper = await openStep(3, { contact: CONTACT, answer: 'Non' });
        const errors = { contact_email: ['Trop de réservations.'], 'custom_answers.0': ['Réponse trop longue.'] };
        mocks.postPublicJson.mockRejectedValue(new JsonRequestError('Trop de réservations.', 422, errors));

        await book(wrapper);
        expect(errorsOf(wrapper)).toEqual(['Trop de réservations.', 'Réponse trop longue.']);
        expect(focusedLabel()).toBe('Courriel du contact');
        expect(wrapper.find('form .q-banner[role="alert"]').exists()).toBe(false);

        await wrapper.get('[aria-label="Courriel du contact"]').setValue('other@example.com');
        await wrapper.get(`[aria-label="${QUESTION}"]`).setValue('Oui');
        await vi.waitFor(() => expect(errorsOf(wrapper)).toEqual([]));
    });

    it('keeps the refusal of the server at its field when the guest changes the language', async () => {
        const wrapper = await openStep(3, { contact: CONTACT, answer: 'Non' });
        const errors = { contact_email: ['Trop de réservations.'], 'custom_answers.0': ['Réponse trop longue.'] };
        mocks.postPublicJson.mockRejectedValue(new JsonRequestError('Trop de réservations.', 422, errors));
        await book(wrapper);
        // Its new sentence tells when the form was checked again.
        await wrapper.get('[aria-label="Nom du contact"]').setValue('');
        await vi.waitFor(() => expect(errorsOf(wrapper)).toContain('Le nom du contact est requis.'));

        i18n.global.locale.value = 'en';

        await vi.waitFor(() =>
            expect(errorsOf(wrapper)).toEqual(['Contact name is required.', 'Trop de réservations.', 'Réponse trop longue.']),
        );
        expect(wrapper.get('input[type="email"]').attributes('aria-invalid')).toBe('true');

        await wrapper.get('input[type="email"]').setValue('other@example.com');
        await vi.waitFor(() => expect(errorsOf(wrapper)).toEqual(['Contact name is required.', 'Réponse trop longue.']));
    });

    it('keeps the refusal of an answer while the guest corrects another one', async () => {
        const questions = [QUESTION, 'Quel est votre âge ?'];
        const answerOne = mocks.fetchPublicJson.getMockImplementation()!;
        mocks.fetchPublicJson.mockImplementation(async (path: string) => {
            const { data } = await answerOne(path);
            return { data: { ...data, ...(data.booking_questions && { booking_questions: questions }) } };
        });
        const wrapper = await openStep(3, { contact: CONTACT, answer: 'Non' });
        const answer = (question: string) => wrapper.get(`[aria-label="${question}"]`);
        await answer(questions[1]!).setValue('Vieux');
        const errors = { 'custom_answers.0': ['Première refusée.'], 'custom_answers.1': ['Deuxième refusée.'] };
        mocks.postPublicJson.mockRejectedValue(new JsonRequestError('Première refusée.', 422, errors));
        await book(wrapper);
        expect(errorsOf(wrapper)).toEqual(['Première refusée.', 'Deuxième refusée.']);

        await answer(questions[0]!).setValue('Oui');

        await vi.waitFor(() => expect(errorsOf(wrapper)).toEqual(['Deuxième refusée.']));
    });

    describe('in another program, opened from the history of the browser', () => {
        const errors = { contact_email: ['Trop de réservations.'], 'custom_answers.0': ['Réponse trop longue.'] };
        const refusal = new JsonRequestError('Trop de réservations.', 422, errors);

        async function openOtherProgram(wrapper: VueWrapper): Promise<void> {
            keepPublicBooking('program-2', {
                tripId: 'trip-1',
                ticketQuantities: { adult: 1 },
                contact: CONTACT,
                answers: { [QUESTION]: 'Non' },
                bookings: [],
            });
            await wrapper.setProps({ identifier: 'program-2' });
            await flushPromises();
            expect(wrapper.get<HTMLInputElement>('input[type="email"]').element.value).toBe(CONTACT.contact_email);
        }

        beforeEach(() => {
            const answerOne = mocks.fetchPublicJson.getMockImplementation()!;
            mocks.fetchPublicJson.mockImplementation(async (path: string) =>
                path.endsWith('/program-2') ? { data: { id: 'program-2', name: 'Program Two' } } : answerOne(path),
            );
        });

        it('shows nothing of what the first one refused', async () => {
            const wrapper = await openStep(3, { contact: CONTACT, answer: 'Non' });
            mocks.postPublicJson.mockRejectedValue(refusal);
            await book(wrapper);
            expect(errorsOf(wrapper)).toHaveLength(2);

            await openOtherProgram(wrapper);

            expect(errorsOf(wrapper)).toEqual([]);
        });

        it('shows nothing of a refusal that comes after', async () => {
            const wrapper = await openStep(3, { contact: CONTACT, answer: 'Non' });
            let refuse = (_error: Error): void => {};
            mocks.postPublicJson.mockReturnValue(new Promise((_resolve, reject) => (refuse = reject)));
            await wrapper.get('form').trigger('submit');
            await vi.waitFor(() => expect(mocks.postPublicJson).toHaveBeenCalled());

            await openOtherProgram(wrapper);
            refuse(refusal);
            await flushPromises();

            expect(errorsOf(wrapper)).toEqual([]);
        });
    });

    it('says again in the new language why the booking failed', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const wrapper = await openStep(3, { contact: CONTACT, answer: 'Non' });
        mocks.postPublicJson.mockRejectedValue(new JsonRequestError('Server Error', 500));
        await book(wrapper);

        i18n.global.locale.value = 'en';
        await flushPromises();

        expect(wrapper.get('form .q-banner[role="alert"]').text()).toBe(en.publicBooking.bookFailed);
    });

    it('shows a refusal that has no field above the buttons', async () => {
        const wrapper = await openStep(3, { contact: CONTACT, answer: 'Non' });
        const errors = { ticket_quantities: ['Plus assez de places.'] };
        mocks.postPublicJson.mockRejectedValue(new JsonRequestError('Plus assez de places.', 422, errors));

        await book(wrapper);

        expect(wrapper.get('form .q-banner[role="alert"]').text()).toBe('Plus assez de places.');
        expect(errorsOf(wrapper)).toEqual([]);
    });

    it.each([
        ['fr', 'Ce programme ne prend plus de réservations.'],
        ['en', 'This program no longer takes bookings.'],
    ] as const)('says in %s that the program takes no more bookings, and keeps what was typed', async (locale, sentence) => {
        const wrapper = await openStep(3, { contact: CONTACT, answer: 'Non' });
        i18n.global.locale.value = locale;
        await flushPromises();
        mocks.postPublicJson.mockRejectedValue(new JsonRequestError('Cet élément est introuvable sur le serveur.', 404));

        await wrapper.get('form').trigger('submit');

        await vi.waitFor(() => expect(wrapper.get('form .q-banner[role="alert"]').text()).toBe(sentence));
        expect(wrapper.findAll<HTMLInputElement>('form input').map((input) => input.element.value)).toEqual(
            expect.arrayContaining(['Julie', 'julie@example.com', '514 555-0100', 'Non']),
        );
    });

    it('says that the booking failed when the server breaks down, and keeps what was typed', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const wrapper = await openStep(3, { contact: CONTACT, answer: 'Non' });
        const outage = new JsonRequestError('Server Error', 500);
        mocks.postPublicJson.mockRejectedValue(outage);

        await book(wrapper);

        expect(wrapper.get('form .q-banner[role="alert"]').text()).toBe(fr.publicBooking.bookFailed);
        expect(wrapper.text()).not.toContain('Server Error');
        expect(wrapper.get<HTMLInputElement>('[aria-label="Nom du contact"]').element.value).toBe('Julie');
        expect(vi.mocked(Sentry.captureException).mock.calls).toEqual([[outage]]);
    });
});
