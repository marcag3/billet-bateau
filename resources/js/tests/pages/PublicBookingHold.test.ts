import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { CreatedBookingPayload } from '../../models/public-booking/public-booking.types';
import PublicProgramDetailPage from '../../pages/PublicProgramDetailPage.vue';
import { quasarOptions } from '../../quasar.options';
import { JsonRequestError } from '../../services/http.client';
import en from '../../utilities/locales/en';
import fr from '../../utilities/locales/fr';
import { keepPublicBooking, readKeptPublicBooking } from '../../utilities/public-booking-storage';

const mocks = vi.hoisted(() => ({ fetchPublicJson: vi.fn(), postPublicJson: vi.fn() }));

vi.mock('../../services/publicApi', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../services/publicApi')>()),
    ...mocks,
}));

enableAutoUnmount(afterEach);

const NOW = new Date('2026-07-01T14:00:00Z');
const SHOW = '/api/public/bookings/hold';
const RESEND = '/api/public/bookings/hold/resend';
const CORRECT = '/api/public/bookings/hold/email';

const pending: CreatedBookingPayload = {
    id: 'booking-1',
    status: 'pending',
    trip_id: 'trip-1',
    total_tickets: 1,
    contact_name: 'Julie',
    contact_email: 'julie@exemple.com',
    confirmation_expires_at: '2026-07-01T14:30:00Z',
    summary: { id: 'booking-1', product_name: 'Rabaska', departure_at: '2026-07-02T14:00:00Z', timezone: 'America/Toronto' },
    total: null,
};
const withSecret = { ...pending, guest_token: 'the-secret' };

/** What the server knows. It never sends the secret again. */
let onServer: CreatedBookingPayload;
let answers: Record<string, () => unknown>;

async function openBooking(kept: CreatedBookingPayload = withSecret, locale = 'fr'): Promise<VueWrapper> {
    keepPublicBooking('program-1', {
        tripId: '',
        ticketQuantities: {},
        contact: { contact_name: '', contact_email: '', contact_phone: '', country: 'CA' },
        answers: {},
        bookings: [kept],
    });
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/programs/:identifier', component: PublicProgramDetailPage }],
    });
    await router.push('/programs/program-1?booking=booking-1');
    const wrapper = mount(PublicProgramDetailPage, {
        props: { identifier: 'program-1' },
        attachTo: document.body,
        global: {
            plugins: [[Quasar, quasarOptions], createI18n({ legacy: false, locale, messages: { en, fr } }), router],
            stubs: { QPage: { template: '<main class="q-page"><slot /></main>' } },
        },
    });
    await flushPromises();
    return wrapper;
}

const button = (wrapper: VueWrapper, label: string) => wrapper.findAll('button').find((item) => item.text() === label);
const emailField = (wrapper: VueWrapper) => wrapper.get<HTMLInputElement>('input[type="email"]');
const status = (wrapper: VueWrapper) => wrapper.get('[data-testid="hold-status"]').text();
const requestsTo = (path: string) => mocks.postPublicJson.mock.calls.filter(([url]) => url === path).map(([, body]) => body);
const refusal = (errors: Record<string, string[]>) => new JsonRequestError(Object.values(errors)[0][0], 422, errors);

async function press(wrapper: VueWrapper, label: string): Promise<void> {
    const target = button(wrapper, label)!;
    target.element.focus();
    await target.trigger('click');
    await flushPromises();
}

async function correctTo(wrapper: VueWrapper, email: string): Promise<void> {
    await press(wrapper, "Corriger l'adresse");
    await emailField(wrapper).setValue(email);
    await press(wrapper, 'Enregistrer et envoyer');
}

describe('a booking on hold', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
        sessionStorage.clear();
        vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
        onServer = pending;
        answers = {
            [SHOW]: () => ({ data: onServer }),
            [RESEND]: () => ({ data: onServer }),
            [CORRECT]: () => ({ data: onServer }),
        };
        mocks.fetchPublicJson.mockImplementation(async (path: string) => ({
            data: path.endsWith('/booking-options')
                ? { trips: [], ticket_types: [], booking_questions: [] }
                : { id: 'program-1', name: 'Port' },
        }));
        mocks.postPublicJson.mockImplementation(async (path: string) => answers[path]());
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it.each([
        ['fr', 'indésirables', ['Renvoyer le courriel', "Corriger l'adresse"]],
        ['en', 'junk mail', ['Send the email again', 'Correct the address']],
    ])('offers a way out when the email does not come (%s)', async (locale, junkMail, labels) => {
        const wrapper = await openBooking(withSecret, locale);

        expect(wrapper.text()).toContain(junkMail);
        labels.forEach((label) => expect(button(wrapper, label)).toBeDefined());
    });

    it('sends the email again and says where', async () => {
        const wrapper = await openBooking();

        await press(wrapper, 'Renvoyer le courriel');

        expect(requestsTo(RESEND)).toEqual([{ token: 'the-secret' }]);
        expect(status(wrapper)).toContain('Courriel renvoyé à julie@exemple.com');
        expect(document.activeElement?.textContent).toContain('Renvoyer le courriel');
    });

    it('says why the email was not sent again', async () => {
        const wrapper = await openBooking();
        answers[RESEND] = () => {
            throw refusal({ booking: ["Attendez encore 40 secondes avant d'en demander un autre."] });
        };

        await press(wrapper, 'Renvoyer le courriel');

        expect(wrapper.findAll('[role="alert"]').map((alert) => alert.text())).toContain(
            "Attendez encore 40 secondes avant d'en demander un autre.",
        );
        expect(status(wrapper)).toBe('');
    });

    it('does not show the text of an outage, whether the email is sent again or corrected', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const wrapper = await openBooking();
        answers[RESEND] = answers[CORRECT] = () => {
            throw new JsonRequestError('Server Error', 500);
        };
        const alerts = () => wrapper.findAll('[role="alert"]').map((alert) => alert.text());

        await press(wrapper, 'Renvoyer le courriel');
        expect(alerts()).toContain(fr.publicBooking.emailRequestFailed);

        await correctTo(wrapper, 'julie@example.com');
        await vi.waitFor(() => expect(requestsTo(CORRECT)).toHaveLength(1));
        await vi.waitFor(() => expect(alerts()).toContain(fr.publicBooking.emailRequestFailed));
        expect(wrapper.text()).not.toContain('Server Error');
        expect(emailField(wrapper).element.value).toBe('julie@example.com');
    });

    it('corrects the address, shows it, and keeps it with the secret', async () => {
        const wrapper = await openBooking();
        await press(wrapper, "Corriger l'adresse");
        expect(emailField(wrapper).element.value).toBe('julie@exemple.com');
        expect(document.activeElement).toBe(emailField(wrapper).element);

        onServer = { ...pending, contact_email: 'julie@example.com' };
        await emailField(wrapper).setValue('julie@example.com');
        await press(wrapper, 'Enregistrer et envoyer');
        await vi.waitFor(() => expect(wrapper.find('input[type="email"]').exists()).toBe(false));
        await flushPromises();

        expect(requestsTo(CORRECT)).toEqual([{ token: 'the-secret', contact_email: 'julie@example.com' }]);
        expect(status(wrapper)).toContain('julie@example.com');
        expect(wrapper.text()).not.toContain('julie@exemple.com');
        expect(document.activeElement?.textContent).toContain("Corriger l'adresse");
        expect(readKeptPublicBooking('program-1')?.bookings).toEqual([
            { ...withSecret, contact_email: 'julie@example.com' },
        ]);
    });

    it('checks the address before it sends it, and shows what the server refuses next to the field', async () => {
        const wrapper = await openBooking();
        await correctTo(wrapper, 'julie@');
        await vi.waitFor(() => expect(wrapper.text()).toContain('Entrez une adresse courriel valide.'));
        expect(requestsTo(CORRECT)).toEqual([]);

        answers[CORRECT] = () => {
            throw refusal({ contact_email: ['Cette adresse courriel a déjà 2 réservations à venir.'] });
        };
        await emailField(wrapper).setValue('julie@example.com');
        await press(wrapper, 'Enregistrer et envoyer');
        await vi.waitFor(() => expect(wrapper.text()).toContain('a déjà 2 réservations'));

        await vi.waitFor(() => expect(document.activeElement).toBe(emailField(wrapper).element));
        expect(emailField(wrapper).element.value).toBe('julie@example.com');
    });

    it('says again in the new language what became of the email', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const wrapper = await openBooking();
        onServer = { ...pending, contact_email: 'julie@example.com' };
        await correctTo(wrapper, 'julie@example.com');
        await vi.waitFor(() => expect(status(wrapper)).toContain('Adresse corrigée'));

        wrapper.vm.$i18n.locale = 'en';
        await flushPromises();
        expect(status(wrapper)).toBe(en.publicBooking.emailCorrected.replace('{email}', 'julie@example.com'));

        answers[RESEND] = () => {
            throw new JsonRequestError('Server Error', 500);
        };
        await press(wrapper, 'Send the email again');
        wrapper.vm.$i18n.locale = 'fr';
        await flushPromises();
        expect(wrapper.findAll('[role="alert"]').map((alert) => alert.text())).toContain(fr.publicBooking.emailRequestFailed);
    });

    it('keeps the refusal of an address at its field when the guest changes the language', async () => {
        const wrapper = await openBooking();
        answers[CORRECT] = () => {
            throw refusal({ contact_email: ['Cette adresse courriel a déjà 2 réservations à venir.'] });
        };
        await correctTo(wrapper, 'julie@example.com');
        await vi.waitFor(() => expect(wrapper.text()).toContain('a déjà 2 réservations'));

        wrapper.vm.$i18n.locale = 'en';
        await vi.waitFor(() => expect(button(wrapper, 'Save and send')).toBeDefined());
        await flushPromises();

        expect(wrapper.text()).toContain('a déjà 2 réservations');
        expect(emailField(wrapper).attributes('aria-invalid')).toBe('true');
    });

    it('gives the focus back when the guest gives up the correction', async () => {
        const wrapper = await openBooking();
        await press(wrapper, "Corriger l'adresse");
        await press(wrapper, 'Annuler');

        expect(wrapper.find('input[type="email"]').exists()).toBe(false);
        expect(document.activeElement?.textContent).toContain("Corriger l'adresse");
    });

    it.each([
        ['confirmed', 'Réservation confirmée'],
        ['expired', 'Places libérées'],
        ['cancelled', 'Réservation annulée'],
        ['trip_cancelled', 'Sortie annulée'],
        ['departed', 'Sortie déjà partie'],
    ] as const)('shows after a reload that the booking is %s', async (newStatus, title) => {
        onServer = { ...pending, status: newStatus };
        const wrapper = await openBooking();

        expect(wrapper.get('h2').text()).toBe(title);
        expect(wrapper.text()).not.toContain('Une dernière étape');
        expect(button(wrapper, 'Renvoyer le courriel')).toBeUndefined();
        expect(button(wrapper, 'Réserver une autre sortie')).toBeDefined();
    });

    it('sees the confirmation when the guest comes back from the email', async () => {
        const wrapper = await openBooking();
        onServer = { ...pending, status: 'confirmed', confirmation_expires_at: null };

        document.dispatchEvent(new Event('visibilitychange'));
        await flushPromises();

        expect(wrapper.get('h2').text()).toBe('Réservation confirmée');
    });

    it('shows the real state when a request is refused because the hold ended', async () => {
        const wrapper = await openBooking();
        onServer = { ...pending, status: 'expired' };
        answers[RESEND] = () => {
            throw refusal({ booking: ['Vos places ont été libérées.'] });
        };

        await press(wrapper, 'Renvoyer le courriel');

        expect(wrapper.get('h2').text()).toBe('Places libérées');
        expect(document.activeElement).toBe(wrapper.get('h2').element);
    });

    it('ignores the state read before a correction when it arrives after', async () => {
        const wrapper = await openBooking();
        let answerLate: (payload: unknown) => void = () => undefined;
        answers[SHOW] = () => new Promise((resolve) => (answerLate = resolve));
        document.dispatchEvent(new Event('visibilitychange'));

        onServer = { ...pending, contact_email: 'julie@example.com' };
        await correctTo(wrapper, 'julie@example.com');
        await vi.waitFor(() => expect(wrapper.find('input[type="email"]').exists()).toBe(false));
        answerLate({ data: pending });
        await flushPromises();

        expect(wrapper.text()).not.toContain('julie@exemple.com');
    });

    it('keeps what it shows without an answer, and offers nothing for a booking kept without a secret', async () => {
        answers[SHOW] = () => {
            throw new TypeError('Failed to fetch');
        };
        expect((await openBooking()).text()).toContain('Une dernière étape');

        const wrapper = await openBooking({ ...pending, status: undefined });
        expect(wrapper.text()).toContain('Une dernière étape');
        expect(button(wrapper, "Corriger l'adresse")).toBeUndefined();
        expect(requestsTo(SHOW)).toHaveLength(1);
    });
});

describe('the end of a hold', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        sessionStorage.clear();
        vi.useFakeTimers({ now: NOW });
        mocks.fetchPublicJson.mockResolvedValue({
            data: { id: 'program-1', name: 'Port', trips: [], ticket_types: [], booking_questions: [] },
        });
        mocks.postPublicJson.mockImplementation(async () => ({ data: onServer }));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('shows on its own that the seats were released', async () => {
        onServer = pending;
        const wrapper = await openBooking();
        expect(wrapper.get('h2').text()).toBe('Une dernière étape');

        onServer = { ...pending, status: 'expired' };
        await vi.advanceTimersByTimeAsync(31 * 60_000);

        expect(wrapper.get('h2').text()).toBe('Places libérées');
    });
});
