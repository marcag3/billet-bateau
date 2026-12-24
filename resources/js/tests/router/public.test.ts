import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PublicEntry from '../../PublicEntry.vue';
import { quasarOptions } from '../../quasar.options';
import router from '../../router/public';
import { i18n } from '../../utilities/i18n';

const TOKEN = 'a'.repeat(64);
const HOME = '/';
const BOOKINGS = '/customer/bookings';
const LOGIN = '/customer/login';

const fetchMock = vi.fn<(path: string) => Promise<Response>>();
let wrapper: VueWrapper;

/** The visitor is not signed in; every other request gets this answer. */
function answerWith(answer: () => Response): void {
    fetchMock.mockImplementation(async (path) =>
        path === '/api/customer/session' ? Response.json({ customer: null }) : answer(),
    );
}

function failNetwork(): never {
    throw new TypeError('Failed to fetch');
}

async function open(address: string): Promise<void> {
    await router.push(address);
    wrapper = mount(PublicEntry, { global: { plugins: [[Quasar, quasarOptions], i18n, router] } });
    await vi.dynamicImportSettled();
    await flushPromises();
}

const pageText = () => wrapper.get('main').text();
const pageLinks = () => wrapper.findAll('main a').map((link) => link.attributes('href'));
const retryButton = () => wrapper.findAll('main button').find((button) => button.text() === 'Try again');

describe('public site', () => {
    beforeEach(() => {
        i18n.global.locale.value = 'en';
        vi.stubGlobal('fetch', fetchMock);
        answerWith(() => Response.json({ data: [] }));
    });

    afterEach(() => {
        wrapper.unmount();
        vi.unstubAllGlobals();
    });

    it.each(['/page/absente', '/programs', '/programs/x/y', '/bookings/cancel/x/y', '/customer/'])(
        'says that %s does not exist and leads to the programs',
        async (address) => {
            await open(address);

            expect(wrapper.get('main h1').text()).toBe('Page not found');
            expect(pageLinks()).toEqual([HOME]);
        },
    );

    it('has a link to the home page in the header', async () => {
        await open('/customer/login');

        expect(wrapper.get('header a[aria-label="Home"]').attributes('href')).toBe(HOME);
    });

    it.each(['/bookings/cancel', '/bookings/cancel/', '/bookings/cancel/short'])(
        'offers the programs and the bookings for the invalid cancellation link %s',
        async (address) => {
            await open(address);

            expect(pageText()).toContain('This cancellation link is invalid.');
            expect(pageLinks()).toEqual([HOME, BOOKINGS]);
            expect(retryButton()).toBeUndefined();
        },
    );

    it.each([
        [`/bookings/cancel/${TOKEN}`, 'checked_in', 'check-in has already started'],
        [`/bookings/confirm/${TOKEN}`, 'invalid', 'This link is invalid'],
        [`/bookings/confirm/${TOKEN}`, 'past_deadline', 'The arrival deadline has passed'],
        [`/customer/link#${TOKEN}`, 'invalid', 'This link is invalid'],
        [`/customer/link#${TOKEN}`, 'already_confirmed', 'already confirmed'],
    ])('offers the programs and the bookings when %s is refused (%s)', async (address, reason, message) => {
        answerWith(() => Response.json({ valid: false, reason }));

        await open(address);

        expect(pageText()).toContain(message);
        expect(pageLinks()).toEqual([HOME, BOOKINGS]);
    });

    it('offers a new link when a customer link has expired', async () => {
        answerWith(() => Response.json({ valid: false, reason: 'expired' }));

        await open(`/customer/link#${TOKEN}`);

        expect(pageLinks()).toEqual([LOGIN, HOME]);
    });

    it('does not offer to try again when the program does not exist', async () => {
        answerWith(() => Response.json({}, { status: 404 }));

        await open('/programs/absent');

        expect(pageText()).toContain('This program was not found.');
        expect(pageLinks()).toEqual([HOME]);
        expect(retryButton()).toBeUndefined();
    });

    it.each([
        ['/', 'Unable to load programs', { data: [{ id: 'p1', name: 'Harbor Tours' }] }, 'Harbor Tours'],
        ['/programs/harbor', 'Unable to load this program', { data: { trips: [], ticket_types: [] } }, 'No upcoming trips'],
        [`/bookings/cancel/${TOKEN}`, 'Unable to load this booking', { valid: true }, 'Confirm cancellation'],
        [`/bookings/confirm/${TOKEN}`, 'Unable to load this booking', { valid: true }, "I'm coming"],
        [`/customer/link#${TOKEN}`, 'Unable to check this link', { valid: false, reason: 'used' }, 'already used'],
    ])('loads %s again after a network failure', async (address, message, payload, loaded) => {
        answerWith(failNetwork);
        await open(address);
        expect(pageText()).toContain(message);

        answerWith(() => Response.json(payload));
        await retryButton()?.trigger('click');
        await flushPromises();

        expect(pageText()).not.toContain(message);
        expect(pageText()).toContain(loaded);
    });
});
