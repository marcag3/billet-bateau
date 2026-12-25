import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import PublicBookingCancelPage from '../../pages/PublicBookingCancelPage.vue';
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
    useRouter: () => ({}),
}));

vi.mock('../../services/publicApi', () => ({
    fetchPublicJson: fetchPublicJsonMock,
    postPublicJson: postPublicJsonMock,
    PublicApiRequestError: class PublicApiRequestError extends Error { },
}));

const ButtonStub = { props: ['label', 'to'], template: '<button>{{ label }}</button>' };

describe('PublicBookingCancelPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        fetchPublicJsonMock.mockResolvedValue({ valid: true, data: { id: 'booking-1' } });
    });

    it.each([
        ['harbor-tours', { name: 'public.program', params: { identifier: 'harbor-tours' } }],
        [null, { name: 'public.home' }],
    ])('offers the other trips once the booking is cancelled (program: %s)', async (slug, to) => {
        postPublicJsonMock.mockResolvedValue({ data: { id: 'booking-1', program_slug: slug } });
        const wrapper = mount(PublicBookingCancelPage, {
            global: {
                plugins: [[Quasar, quasarOptions]],
                stubs: {
                    QPage: { template: '<div><slot /></div>' },
                    QBtn: ButtonStub,
                },
            },
        });
        await flushPromises();
        const button = (label: string) =>
            wrapper.findAllComponents(ButtonStub).find((candidate) => candidate.props('label') === label);
        expect(button('publicBookingCancel.seeOtherTrips')).toBeUndefined();

        await button('publicBookingCancel.confirmButton')?.trigger('click');
        await flushPromises();

        expect(button('publicBookingCancel.seeOtherTrips')?.props('to')).toEqual(to);
    });
});
