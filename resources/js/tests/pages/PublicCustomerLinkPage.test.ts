import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import PublicCustomerLinkPage from '../../pages/PublicCustomerLinkPage.vue';
import { quasarOptions } from '../../quasar.options';
import { useCustomerSession } from '../../composables/useCustomerSession';
import { JsonRequestError } from '../../services/http.client';
import { readSessionChange } from '../../store/auth-marker';

const TOKEN = 'a'.repeat(64);
const PREVIEW_URL = '/api/customer/link/preview';
const USE_URL = '/api/customer/link/use';

const { postPublicJsonMock } = vi.hoisted(() => ({ postPublicJsonMock: vi.fn() }));

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({ locale: { value: 'en' }, t: (key: string) => key }),
}));
vi.mock('vue-router', () => ({ useRoute: () => ({ hash: `#${TOKEN}` }) }));
vi.mock('../../services/publicApi', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../services/publicApi')>()),
    postPublicJson: postPublicJsonMock,
}));

const validPreview = {
    valid: true,
    data: {
        email: 'alex@example.com',
        booking: {
            id: 'booking-1',
            program_name: 'Harbor Tours',
            departure_at: '2026-06-19T18:00:00Z',
            timezone: 'America/Toronto',
            ticket_summary: '2 × Adult',
        },
    },
};

enableAutoUnmount(afterEach);

async function mountPage() {
    const wrapper = mount(PublicCustomerLinkPage, {
        attachTo: document.body,
        global: {
            plugins: [[Quasar, quasarOptions]],
            stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
        },
    });
    await flushPromises();

    return wrapper;
}

describe('PublicCustomerLinkPage', () => {
    beforeEach(() => {
        postPublicJsonMock.mockReset();
    });

    it('uses the link only when the customer presses the button', async () => {
        const customer = { name: 'Alex', email: 'alex@example.com' };
        postPublicJsonMock.mockImplementation(async (url: string) =>
            url === USE_URL ? { customer } : validPreview,
        );

        const sessionBefore = readSessionChange();
        const wrapper = await mountPage();
        expect(postPublicJsonMock.mock.calls).toEqual([[PREVIEW_URL, { token: TOKEN }]]);

        await wrapper.get('[data-testid="use-link"]').trigger('click');
        await flushPromises();

        expect(postPublicJsonMock).toHaveBeenLastCalledWith(USE_URL, { token: TOKEN });
        expect(wrapper.text()).toContain('publicCustomerLink.confirmedTitle');
        expect(useCustomerSession().customer.value).toEqual(customer);
        // The session has another cookie: the other tabs drop what they wait for.
        expect(readSessionChange()).not.toBe(sessionBefore);
    });

    it('explains that the delay passed while the page was open', async () => {
        postPublicJsonMock.mockResolvedValueOnce(validPreview);
        const wrapper = await mountPage();

        postPublicJsonMock
            .mockRejectedValueOnce(new JsonRequestError('', 422))
            .mockResolvedValueOnce({ valid: false, reason: 'booking_expired' });
        await wrapper.get('[data-testid="use-link"]').trigger('click');
        await flushPromises();

        expect(wrapper.text()).toContain('publicCustomerLink.bookingExpired');
        expect(wrapper.find('[data-testid="use-link"]').exists()).toBe(false);
    });

    it('says to wait after too many requests, then opens the same link', async () => {
        const customer = { name: 'Alex', email: 'alex@example.com' };
        const tooMany = new JsonRequestError('Too Many Attempts.', 429);
        postPublicJsonMock.mockRejectedValueOnce(tooMany);
        const wrapper = await mountPage();
        expect(wrapper.get('h1').text()).toBe('publicCustomerLink.tooMany');

        postPublicJsonMock.mockResolvedValueOnce(validPreview);
        await wrapper.get('button').trigger('click');
        await flushPromises();
        postPublicJsonMock.mockRejectedValueOnce(tooMany);
        await wrapper.get('[data-testid="use-link"]').trigger('click');
        await flushPromises();
        expect(wrapper.text()).toContain('publicCustomerLink.tooMany');

        postPublicJsonMock.mockResolvedValueOnce({ customer });
        await wrapper.get('[data-testid="use-link"]').trigger('click');
        await flushPromises();
        expect(wrapper.text()).toContain('publicCustomerLink.confirmedTitle');
        expect(wrapper.text()).not.toContain('publicCustomerLink.tooMany');
    });

    describe('focus after the main button', () => {
        async function mountFocusedPage(preview: unknown) {
            postPublicJsonMock.mockResolvedValueOnce(preview);
            const wrapper = await mountPage();
            const button = wrapper.get<HTMLElement>('[data-testid="use-link"]');
            button.element.focus();

            return { wrapper, button };
        }

        it.each([
            ['the booking is confirmed', validPreview, 'publicCustomerLink.confirmedTitle'],
            [
                'the customer is signed in',
                { valid: true, data: { email: 'alex@example.com', booking: null } },
                'publicCustomerLink.signedInTitle',
            ],
        ])('goes to the title when %s', async (_, preview, title) => {
            const { wrapper, button } = await mountFocusedPage(preview);

            postPublicJsonMock.mockResolvedValueOnce({ customer: { name: 'Alex', email: 'alex@example.com' } });
            await button.trigger('click');
            await flushPromises();

            expect(wrapper.get('h1').text()).toBe(title);
            expect(document.activeElement).toBe(wrapper.get('h1').element);
        });

        it('stays on the button until the reason of a refusal is known, then goes to it', async () => {
            const { wrapper, button } = await mountFocusedPage(validPreview);

            let answer = (_: unknown) => {};
            postPublicJsonMock
                .mockRejectedValueOnce(new JsonRequestError('', 422))
                .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
            await button.trigger('click');
            await flushPromises();
            expect(postPublicJsonMock).toHaveBeenLastCalledWith(PREVIEW_URL, { token: TOKEN });
            expect(document.activeElement).toBe(button.element);

            answer({ valid: false, reason: 'booking_expired' });
            await flushPromises();
            expect(wrapper.get('h1').text()).toBe('publicCustomerLink.bookingExpired');
            expect(document.activeElement).toBe(wrapper.get('h1').element);
        });
    });

    describe('« Try again »', () => {
        async function mountFailedPage() {
            postPublicJsonMock.mockRejectedValueOnce(new Error('offline'));
            const wrapper = await mountPage();
            const button = wrapper.get<HTMLElement>('button');
            expect(button.text()).toBe('publicCustomerBookings.retry');
            expect(document.activeElement).toBe(document.body);
            button.element.focus();

            return { wrapper, button };
        }

        it('keeps the focus while it loads, and after each new failure', async () => {
            const { wrapper, button } = await mountFailedPage();

            for (let attempt = 0; attempt < 2; attempt += 1) {
                let fail = (_: unknown) => {};
                postPublicJsonMock.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
                await button.trigger('click');
                expect(button.find('.q-spinner').exists()).toBe(true);
                expect(document.activeElement).toBe(button.element);

                fail(new Error('offline'));
                await flushPromises();
                expect(button.find('.q-spinner').exists()).toBe(false);
                expect(wrapper.get('h1').text()).toBe('publicCustomerLink.loadFailed');
                expect(document.activeElement).toBe(button.element);
            }
        });

        it.each([
            ['the link works', validPreview, 'publicCustomerLink.confirmTitle'],
            ['the link expired', { valid: false, reason: 'expired' }, 'publicCustomerLink.linkExpired'],
        ])('moves the focus to the title when %s', async (_, answer, title) => {
            const { wrapper, button } = await mountFailedPage();

            postPublicJsonMock.mockResolvedValueOnce(answer);
            await button.trigger('click');
            await flushPromises();

            expect(wrapper.get('h1').text()).toBe(title);
            expect(wrapper.text()).not.toContain('publicCustomerBookings.retry');
            expect(document.activeElement).toBe(wrapper.get('h1').element);
        });
    });
});
