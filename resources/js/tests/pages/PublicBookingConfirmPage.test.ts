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
    PublicApiRequestError: class PublicApiRequestError extends Error { },
}));

async function mountPage() {
    const wrapper = mount(PublicBookingConfirmPage, {
        global: {
            plugins: [[Quasar, quasarOptions]],
            stubs: { QPage: { template: '<div><slot /></div>' } },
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

    it('explains why a guest can no longer answer', async () => {
        fetchPublicJsonMock.mockResolvedValue({ valid: false, reason: 'past_deadline' });

        const wrapper = await mountPage();

        expect(wrapper.text()).toContain('publicBookingConfirm.pastDeadline');
        expect(wrapper.text()).not.toContain('publicBookingConfirm.confirmButton');
    });
});
