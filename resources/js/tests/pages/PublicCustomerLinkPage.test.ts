import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import PublicCustomerLinkPage from '../../pages/PublicCustomerLinkPage.vue';
import { quasarOptions } from '../../quasar.options';
import { useCustomerSession } from '../../composables/useCustomerSession';
import { PublicApiRequestError } from '../../services/publicApi';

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

async function mountPage() {
    const wrapper = mount(PublicCustomerLinkPage, {
        global: {
            plugins: [[Quasar, quasarOptions]],
            stubs: { QPage: { template: '<div><slot /></div>' } },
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

        const wrapper = await mountPage();
        expect(postPublicJsonMock.mock.calls).toEqual([[PREVIEW_URL, { token: TOKEN }]]);

        await wrapper.get('[data-testid="use-link"]').trigger('click');
        await flushPromises();

        expect(postPublicJsonMock).toHaveBeenLastCalledWith(USE_URL, { token: TOKEN });
        expect(wrapper.text()).toContain('publicCustomerLink.confirmedTitle');
        expect(useCustomerSession().customer.value).toEqual(customer);
    });

    it('explains that the delay passed while the page was open', async () => {
        postPublicJsonMock.mockResolvedValueOnce(validPreview);
        const wrapper = await mountPage();

        postPublicJsonMock
            .mockRejectedValueOnce(new PublicApiRequestError('', 422, {}))
            .mockResolvedValueOnce({ valid: false, reason: 'booking_expired' });
        await wrapper.get('[data-testid="use-link"]').trigger('click');
        await flushPromises();

        expect(wrapper.text()).toContain('publicCustomerLink.bookingExpired');
        expect(wrapper.find('[data-testid="use-link"]').exists()).toBe(false);
    });

    it('says to wait after too many requests, then opens the same link', async () => {
        const customer = { name: 'Alex', email: 'alex@example.com' };
        const tooMany = new PublicApiRequestError('Too Many Attempts.', 429, {});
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
});
