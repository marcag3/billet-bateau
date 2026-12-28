import * as Sentry from '@sentry/vue';
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Component } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import PublicBookingCancelPage from '../../pages/PublicBookingCancelPage.vue';
import PublicBookingConfirmPage from '../../pages/PublicBookingConfirmPage.vue';
import PublicCustomerBookingsPage from '../../pages/PublicCustomerBookingsPage.vue';
import PublicCustomerLinkPage from '../../pages/PublicCustomerLinkPage.vue';
import PublicCustomerLoginPage from '../../pages/PublicCustomerLoginPage.vue';
import PublicHomePage from '../../pages/PublicHomePage.vue';
import PublicNotFoundPage from '../../pages/PublicNotFoundPage.vue';
import PublicProgramDetailPage from '../../pages/PublicProgramDetailPage.vue';
import { quasarOptions } from '../../quasar.options';
import { i18n, setLocale } from '../../utilities/i18n';
import en from '../../utilities/locales/en';
import fr from '../../utilities/locales/fr';

vi.mock('@sentry/vue', () => ({ captureException: vi.fn() }));

enableAutoUnmount(afterEach);

const TOKEN = 'a'.repeat(64);

type Answer = () => Response | Promise<Response>;

const outage: Answer = () => Response.json({ message: 'Server Error' }, { status: 500 });
const refusal: Answer = () =>
    Response.json({ message: 'No.', errors: { booking: ['This trip has already departed.'] } }, { status: 422 });
const tooMany: Answer = () => Response.json({ message: 'Too many requests.' }, { status: 429 });
const proxyRefusal: Answer = () => new Response('<html>', { status: 413 });
const wifiLoginPage: Answer = () => new Response('<html>Sign in to the Wi-Fi</html>', { headers: { 'Content-Type': 'text/html' } });
const noNetwork: Answer = () => Promise.reject(new TypeError('Failed to fetch'));

/** What the server answers to a read, then to a change. */
function serverAnswers(answers: { read: Answer; change?: Answer }): void {
    vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init: RequestInit = {}) =>
            (init.method ?? 'GET') === 'GET' ? answers.read() : (answers.change ?? answers.read)(),
        ),
    );
}

const booking: Answer = () => Response.json({ valid: true, data: { id: 'booking-1' } });
const link: Answer = () => Response.json({ valid: true, data: { email: 'marie@example.com', booking: null } });

async function open(page: Component, props: Record<string, unknown> = {}): Promise<VueWrapper> {
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/', name: 'public.home', component: { template: '<div />' } },
            { path: '/customer/login', name: 'public.customer.login', component: { template: '<div />' } },
            { path: '/customer/bookings', name: 'public.customer.bookings', component: { template: '<div />' } },
            { path: '/programs/:identifier', name: 'public.program', component: { template: '<div />' } },
            { path: '/bookings/cancel/:token', name: 'public.booking.cancel', component: { template: '<div />' } },
        ],
    });
    await router.push(`/bookings/cancel/${TOKEN}#${TOKEN}`);
    const wrapper = mount(page, {
        props,
        attachTo: document.body,
        global: {
            plugins: [[Quasar, quasarOptions], i18n, router],
            stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
        },
    });
    await flushPromises();
    return wrapper;
}

async function press(wrapper: VueWrapper, label: string): Promise<void> {
    const button = wrapper.findAll('button').find((candidate) => candidate.text() === label);
    expect(button, `the button « ${label} »`).toBeDefined();
    await button!.trigger('click');
    await flushPromises();
}

const pages = { fr, en };

/** Pages with a button that changes something, and their own sentence for a failure. */
const changes: [string, Component, (texts: typeof fr) => [button: string, failure: string]][] = [
    [
        'cancel a booking',
        PublicBookingCancelPage,
        (texts) => [texts.publicBookingCancel.confirmButton, texts.publicBookingCancel.cancelFailed],
    ],
    [
        'say that one will come',
        PublicBookingConfirmPage,
        (texts) => [texts.publicBookingConfirm.confirmButton, texts.publicBookingConfirm.confirmFailed],
    ],
];

const loads: [string, Component, (texts: typeof fr) => string, Record<string, unknown>?][] = [
    ['the booking to cancel', PublicBookingCancelPage, (texts) => texts.publicBookingCancel.loadFailed],
    ['the booking to confirm', PublicBookingConfirmPage, (texts) => texts.publicBookingConfirm.loadFailed],
    ['the bookings of a customer', PublicCustomerBookingsPage, (texts) => texts.publicCustomerBookings.loadFailed],
    ['a link of a customer', PublicCustomerLinkPage, (texts) => texts.publicCustomerLink.loadFailed],
    ['the programs', PublicHomePage, (texts) => texts.publicHome.loadError],
    ['a program', PublicProgramDetailPage, (texts) => texts.publicProgram.loadFailed, { identifier: 'port' }],
];

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(Sentry.captureException).mockClear();
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    setLocale('en');
});

describe.each(['fr', 'en'] as const)('an error on a public page (%s)', (locale) => {
    const texts = pages[locale] as typeof fr;

    beforeEach(() => setLocale(locale));

    it.each(changes)('keeps the text of an outage for us: %s', async (_name, page, textsOf) => {
        const [button, failure] = textsOf(texts);
        serverAnswers({ read: booking, change: outage });
        const wrapper = await open(page);

        await press(wrapper, button);

        expect(wrapper.text()).toContain(failure);
        expect(wrapper.text()).not.toContain('Server Error');
        expect(vi.mocked(Sentry.captureException).mock.calls).toEqual([[expect.objectContaining({ status: 500 })]]);
    });

    it.each(changes)('shows why the server refuses: %s', async (_name, page, textsOf) => {
        serverAnswers({ read: booking, change: refusal });
        const wrapper = await open(page);

        await press(wrapper, textsOf(texts)[0]);

        expect(wrapper.text()).toContain('This trip has already departed.');
        expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it.each(changes)('has a sentence for a refusal without one, and reports it: %s', async (_name, page, textsOf) => {
        const [button, failure] = textsOf(texts);
        serverAnswers({ read: booking, change: proxyRefusal });
        const wrapper = await open(page);

        await press(wrapper, button);

        expect(wrapper.text()).toContain(failure);
        expect(Sentry.captureException).toHaveBeenCalledOnce();
    });

    describe.each([
        ['no network', noNetwork],
        ['the login page of a Wi-Fi', wifiLoginPage],
    ])('with %s', (_answer, answer) => {
        it.each(changes)('says that nothing was done: %s', async (_name, page, textsOf) => {
            const [button] = textsOf(texts);
            serverAnswers({ read: booking, change: answer });
            const wrapper = await open(page);

            await press(wrapper, button);

            expect(wrapper.text()).toContain(texts.connection.serverUnreachable);
            // The button is still there: the booking has not changed.
            expect(wrapper.text()).toContain(button);
            expect(Sentry.captureException).not.toHaveBeenCalled();
        });

        it.each(loads)('says that the server is out of reach instead of %s', async (_name, page, _failure, props) => {
            serverAnswers({ read: answer });

            const wrapper = await open(page, props);

            expect(wrapper.text()).toContain(texts.connection.serverUnreachable);
            expect(Sentry.captureException).not.toHaveBeenCalled();
        });
    });

    it.each(loads)('keeps the text of an outage for us instead of %s', async (_name, page, failure, props) => {
        serverAnswers({ read: outage });

        const wrapper = await open(page, props);

        expect(wrapper.text()).toContain(failure(texts));
        expect(wrapper.text()).not.toContain('Server Error');
        expect(Sentry.captureException).toHaveBeenCalledOnce();
    });

    it.each<[string, Answer, (texts: typeof fr) => string, number]>([
        ['an outage', outage, (all) => all.publicCustomerLogin.failed, 1],
        ['too many requests', tooMany, () => 'Too many requests.', 0],
        ['no network', noNetwork, (all) => all.connection.serverUnreachable, 0],
    ])('explains why the sign-in link is not sent: %s', async (_name, answer, sentence, reports) => {
        serverAnswers({ read: answer });
        const wrapper = await open(PublicCustomerLoginPage);

        await wrapper.get('input[type="email"]').setValue('marie@example.com');
        await wrapper.get('form').trigger('submit');

        await vi.waitFor(() => expect(wrapper.text()).toContain(sentence(texts)));
        expect(Sentry.captureException).toHaveBeenCalledTimes(reports);
    });

    it('explains why the sign-in link is not used', async () => {
        const answers = [link, outage, noNetwork, tooMany];
        serverAnswers({ read: outage, change: () => answers.shift()!() });
        const wrapper = await open(PublicCustomerLinkPage);
        const use = async () => {
            await wrapper.get('[data-testid="use-link"]').trigger('click');
            await flushPromises();
            return wrapper.text();
        };

        expect(await use()).toContain(texts.publicCustomerLink.useFailed);
        expect(await use()).toContain(texts.connection.serverUnreachable);
        expect(await use()).toContain(texts.publicCustomerLink.tooMany);
        expect(Sentry.captureException).toHaveBeenCalledOnce();
    });
});

describe('a sign-in link that the server sent', () => {
    it.each(['fr', 'en'] as const)('is announced with its address, without an error (%s)', async (locale) => {
        setLocale(locale);
        // `CustomerLinkApiTest` has the same answer.
        serverAnswers({ read: outage, change: () => new Response(null, { status: 204 }) });
        const wrapper = await open(PublicCustomerLoginPage);

        await wrapper.get('input[type="email"]').setValue('marie@example.com');
        await wrapper.get('form').trigger('submit');

        const sent = pages[locale].publicCustomerLogin.sent.replace('{email}', 'marie@example.com');
        await vi.waitFor(() => expect(wrapper.text()).toContain(sent));
        expect(wrapper.text()).not.toContain(pages[locale].connection.serverUnreachable);
        expect(wrapper.find('form').exists()).toBe(false);
    });
});

describe('the title of the tab', () => {
    const texts = fr.publicCustomerLink;
    const linkFor = (booking: { id: string } | null): Answer => () =>
        Response.json({ valid: true, data: { email: 'marie@example.com', booking } });
    const refused = (reason: string): Answer => () => Response.json({ valid: false, reason });

    beforeEach(() => {
        setLocale('fr');
        document.head.innerHTML = '<meta name="application-name" content="Billet Bateau">';
        document.title = 'Billet Bateau';
    });

    const tabTitle = () => document.title.replace(/ – Billet Bateau$/, '');

    it.each<[string, Component, Answer, string, Record<string, unknown>?]>([
        ['a link to confirm', PublicCustomerLinkPage, linkFor({ id: 'booking-1' }), texts.confirmTitle],
        ['a link to sign in', PublicCustomerLinkPage, linkFor(null), texts.signInTitle],
        ['a booking already confirmed', PublicCustomerLinkPage, refused('already_confirmed'), texts.alreadyConfirmed],
        ['a booking whose delay passed', PublicCustomerLinkPage, refused('booking_expired'), texts.bookingExpired],
        ['a trip that left', PublicCustomerLinkPage, refused('departed'), texts.departed],
        ['an expired link', PublicCustomerLinkPage, refused('expired'), texts.linkExpired],
        ['a used link', PublicCustomerLinkPage, refused('used'), texts.linkUsed],
        ['a cancelled booking', PublicCustomerLinkPage, refused('invalid'), texts.invalidLink],
        ['a link during an outage', PublicCustomerLinkPage, outage, texts.loadFailed],
        ['a cancellation too late', PublicBookingCancelPage, refused('past_departure'), fr.publicBookingCancel.pastDeparture],
        ['a confirmation too late', PublicBookingConfirmPage, refused('past_deadline'), fr.publicBookingConfirm.pastDeadline],
        ['a program during an outage', PublicProgramDetailPage, outage, fr.publicProgram.loadFailed, { identifier: 'port' }],
        ['an address without a page', PublicNotFoundPage, outage, fr.notFoundPage.title],
    ])('says the same as the page: %s', async (_name, page, answer, title, props) => {
        serverAnswers({ read: answer });

        const wrapper = await open(page, props);

        expect(wrapper.get('h1').text()).toBe(title);
        expect(tabTitle()).toBe(title);
    });

    it('follows the page from a failure to the link, then to what it did', async () => {
        let answer = outage;
        serverAnswers({ read: () => answer() });
        const wrapper = await open(PublicCustomerLinkPage);
        const titles = () => [wrapper.get('h1').text(), tabTitle()];

        answer = linkFor({ id: 'booking-1' });
        await press(wrapper, fr.publicCustomerBookings.retry);
        expect(titles()).toEqual([texts.confirmTitle, texts.confirmTitle]);

        await press(wrapper, texts.confirmButton);
        expect(titles()).toEqual([texts.confirmedTitle, texts.confirmedTitle]);
    });

    it('says nothing of a link before the answer', async () => {
        serverAnswers({ read: () => new Promise<Response>(() => {}) });

        await open(PublicCustomerLinkPage);

        expect(document.title).toBe('Billet Bateau');
    });
});

describe.each([
    ['fr', 'en'],
    ['en', 'fr'],
] as const)('an error already shown when the guest goes from %s to %s', (from, to) => {
    const before = pages[from] as typeof fr;
    const after = pages[to] as typeof fr;

    beforeEach(() => {
        setLocale(from);
        document.head.innerHTML = '<meta name="application-name" content="Billet Bateau">';
    });

    async function changeLanguage(locale: 'fr' | 'en'): Promise<void> {
        setLocale(locale);
        await flushPromises();
    }

    it.each(loads)('follows the language, and is reported once: %s', async (_name, page, failure, props) => {
        serverAnswers({ read: outage });
        const wrapper = await open(page, props);
        expect(wrapper.text()).toContain(failure(before));
        const retry = wrapper.findAll('button').find((button) => button.text() === before.publicCustomerBookings.retry)!;
        retry.element.focus();

        await changeLanguage(to);

        expect(wrapper.text()).toContain(failure(after));
        expect(wrapper.text()).not.toContain(failure(before));
        expect(document.title).not.toContain(failure(before));
        expect(document.activeElement).toBe(retry.element);
        expect(retry.text()).toBe(after.publicCustomerBookings.retry);

        await changeLanguage(from);
        await changeLanguage(to);

        expect(wrapper.text()).toContain(failure(after));
        expect(Sentry.captureException).toHaveBeenCalledOnce();
    });

    it.each(loads)('says again that the server is out of reach instead of %s', async (_name, page, _failure, props) => {
        serverAnswers({ read: noNetwork });
        const wrapper = await open(page, props);

        await changeLanguage(to);

        expect(wrapper.text()).toContain(after.connection.serverUnreachable);
    });

    it.each(changes)('follows the language after a button: %s', async (_name, page, textsOf) => {
        serverAnswers({ read: booking, change: outage });
        const wrapper = await open(page);
        await press(wrapper, textsOf(before)[0]);

        await changeLanguage(to);

        expect(wrapper.text()).toContain(textsOf(after)[1]);
        expect(wrapper.text()).not.toContain(textsOf(before)[1]);
    });

    it.each(changes)('keeps a sentence of the server, which only the server can translate: %s', async (_name, page, textsOf) => {
        serverAnswers({ read: booking, change: refusal });
        const wrapper = await open(page);
        await press(wrapper, textsOf(before)[0]);

        await changeLanguage(to);

        expect(wrapper.text()).toContain('This trip has already departed.');
    });

    it.each<[string, Component, string, (texts: typeof fr) => string]>([
        ['a used link', PublicCustomerLinkPage, 'used', (texts) => texts.publicCustomerLink.linkUsed],
        ['an unknown link', PublicCustomerLinkPage, 'invalid', (texts) => texts.publicCustomerLink.invalidLink],
        ['a cancellation too late', PublicBookingCancelPage, 'past_departure', (texts) => texts.publicBookingCancel.pastDeparture],
        ['a confirmation too late', PublicBookingConfirmPage, 'past_deadline', (texts) => texts.publicBookingConfirm.pastDeadline],
    ])('changes with the title of the tab: %s', async (_name, page, reason, sentence) => {
        serverAnswers({ read: () => Response.json({ valid: false, reason }) });
        const wrapper = await open(page);

        await changeLanguage(to);

        expect(wrapper.get('h1').text()).toBe(sentence(after));
        expect(document.title).toBe(`${sentence(after)} – Billet Bateau`);
    });

    it('says again why the link of a customer was not used', async () => {
        serverAnswers({ read: outage, change: link });
        const wrapper = await open(PublicCustomerLinkPage);
        serverAnswers({ read: tooMany });
        await press(wrapper, before.publicCustomerLink.signInButton);
        expect(wrapper.text()).toContain(before.publicCustomerLink.tooMany);

        await changeLanguage(to);

        expect(wrapper.text()).toContain(after.publicCustomerLink.tooMany);
    });

    it('says again what is wrong in the sign-in form, then why the link is not sent', async () => {
        serverAnswers({ read: outage });
        const wrapper = await open(PublicCustomerLoginPage);
        await wrapper.get('form').trigger('submit');
        await vi.waitFor(() => expect(wrapper.text()).toContain(before.auth.validationRequired));

        await changeLanguage(to);
        await vi.waitFor(() => expect(wrapper.text()).toContain(after.auth.validationRequired));

        await wrapper.get('input[type="email"]').setValue('marie@example.com');
        await wrapper.get('form').trigger('submit');
        await vi.waitFor(() => expect(wrapper.text()).toContain(after.publicCustomerLogin.failed));
        await changeLanguage(from);
        expect(wrapper.text()).toContain(before.publicCustomerLogin.failed);
    });
});
