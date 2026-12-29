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

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({ locale: { value: 'en' }, t: (key: string) => key }),
}));

vi.mock('vue-router', () => ({
    useRoute: () => ({ params: { token: TOKEN } }),
    useRouter: () => ({}),
}));

vi.mock('../../services/publicApi', () => ({
    fetchPublicJson: fetchPublicJsonMock,
    postPublicJson: postPublicJsonMock,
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
                    QPage: { template: '<main class="q-page"><slot /></main>' },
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

    it('says that the booking is already cancelled when the page opens again', async () => {
        fetchPublicJsonMock.mockResolvedValue({ valid: false, reason: 'already_cancelled' });
        const wrapper = mount(PublicBookingCancelPage, {
            global: {
                plugins: [[Quasar, quasarOptions]],
                stubs: { QPage: { template: '<main class="q-page"><slot /></main>' }, QBtn: ButtonStub },
            },
        });
        await flushPromises();

        expect(wrapper.text()).toContain('publicBookingCancel.alreadyCancelled');
    });

    describe('focus', () => {
        async function mountFocusedPage() {
            const wrapper = mount(PublicBookingCancelPage, {
                attachTo: document.body,
                global: {
                    plugins: [[Quasar, quasarOptions]],
                    stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
                },
            });
            await flushPromises();
            const button = wrapper.get<HTMLElement>('button');
            expect(button.text()).toBe('publicBookingCancel.confirmButton');
            button.element.focus();

            return { wrapper, button };
        }

        it('goes to the title that says that the booking is cancelled', async () => {
            postPublicJsonMock.mockResolvedValue({ data: { id: 'booking-1', program_slug: null } });
            const { wrapper, button } = await mountFocusedPage();

            await button.trigger('click');
            await flushPromises();

            expect(wrapper.get('h1').text()).toBe('publicBookingCancel.successTitle');
            expect(document.activeElement).toBe(wrapper.get('h1').element);
        });

        it('stays on the button when the server refuses', async () => {
            let refuse = (_: unknown) => {};
            postPublicJsonMock.mockReturnValue(new Promise((_, reject) => (refuse = reject)));
            const { wrapper, button } = await mountFocusedPage();

            await button.trigger('click');
            // A browser drops the focus of a disabled button, unlike jsdom.
            expect(button.attributes('disabled')).toBeUndefined();
            await button.trigger('click');
            expect(postPublicJsonMock).toHaveBeenCalledTimes(1);

            refuse(new Error('offline'));
            await flushPromises();
            expect(wrapper.text()).toContain('publicBookingCancel.cancelFailed');
            expect(document.activeElement).toBe(button.element);
        });
    });
});
