import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import PublicBookingConfirmPage from '../../pages/PublicBookingConfirmPage.vue';
import { quasarOptions } from '../../quasar.options';

const TOKEN = 'a'.repeat(64);

const { fetchPublicJsonMock, postPublicJsonMock } = vi.hoisted(() => ({
    fetchPublicJsonMock: vi.fn(),
    postPublicJsonMock: vi.fn(),
}));

vi.mock('vue-i18n', () => ({
    useI18n: () => ({ locale: { value: 'en' }, t: (key: string) => key }),
}));

vi.mock('vue-router', () => ({
    useRoute: () => ({ params: { token: TOKEN } }),
}));

vi.mock('../../services/publicApi', () => ({
    fetchPublicJson: fetchPublicJsonMock,
    postPublicJson: postPublicJsonMock,
    publicApiErrorStatus: () => null,
    PublicApiRequestError: class PublicApiRequestError extends Error { },
}));

async function mountPage() {
    const wrapper = mount(PublicBookingConfirmPage, {
        attachTo: document.body,
        global: {
            plugins: [[Quasar, quasarOptions]],
            stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
        },
    });
    await flushPromises();

    return wrapper;
}

describe('PublicBookingConfirmPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        fetchPublicJsonMock.mockResolvedValue({
            valid: true,
            data: {
                id: 'booking-1',
                program_name: 'Harbor Tours',
                departure_at: '2026-06-19T18:00:00Z',
                timezone: 'America/Toronto',
                ticket_summary: '2 × Adult',
                attendance_confirmed: false,
            },
        });
        postPublicJsonMock.mockResolvedValue({ data: {} });
    });

    it('answers only when the guest presses the button', async () => {
        const wrapper = await mountPage();
        expect(wrapper.text()).toContain('arrivalNotice.instruction');
        expect(postPublicJsonMock).not.toHaveBeenCalled();

        const button = wrapper
            .findAll('button')
            .find((candidate) => candidate.text() === 'publicBookingConfirm.confirmButton');
        await button?.trigger('click');
        await flushPromises();

        expect(postPublicJsonMock).toHaveBeenCalledWith(`/api/public/bookings/confirm/${TOKEN}`, {});
        expect(wrapper.text()).toContain('publicBookingConfirm.successTitle');
        expect(wrapper.text()).not.toContain('publicBookingConfirm.confirmButton');
    });

    it('moves the focus to the title that thanks the guest', async () => {
        const wrapper = await mountPage();
        const button = wrapper.get<HTMLElement>('button');
        button.element.focus();

        await button.trigger('click');
        await flushPromises();

        expect(wrapper.get('h1').text()).toBe('publicBookingConfirm.successTitle');
        expect(document.activeElement).toBe(wrapper.get('h1').element);
    });

    it('keeps the focus on the button when the answer is refused', async () => {
        const wrapper = await mountPage();
        const button = wrapper.get<HTMLElement>('button');
        button.element.focus();
        let refuse = (_: unknown) => {};
        postPublicJsonMock.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));

        await button.trigger('click');
        // A browser drops the focus of a disabled button, unlike jsdom.
        expect(button.attributes('disabled')).toBeUndefined();
        await button.trigger('click');
        expect(postPublicJsonMock).toHaveBeenCalledTimes(1);

        refuse(new Error('offline'));
        await flushPromises();
        expect(wrapper.text()).toContain('publicBookingConfirm.confirmFailed');
        expect(document.activeElement).toBe(button.element);
    });

    it('explains why a guest can no longer answer', async () => {
        fetchPublicJsonMock.mockResolvedValue({ valid: false, reason: 'past_deadline' });

        const wrapper = await mountPage();

        expect(wrapper.text()).toContain('publicBookingConfirm.pastDeadline');
        expect(wrapper.text()).not.toContain('publicBookingConfirm.confirmButton');
    });

    it('keeps the focus when the guest tries again after a failure', async () => {
        fetchPublicJsonMock.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
        const wrapper = await mountPage();
        const button = wrapper.get<HTMLElement>('button');
        button.element.focus();

        await button.trigger('click');
        await flushPromises();
        expect(wrapper.get('h1').text()).toBe('publicBookingConfirm.loadFailed');
        expect(document.activeElement).toBe(button.element);

        await button.trigger('click');
        await flushPromises();
        expect(wrapper.get('h1').text()).toBe('publicBookingConfirm.title');
        expect(document.activeElement).toBe(wrapper.get('h1').element);
    });
});
