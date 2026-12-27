import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppPageLoadNotice from '../../components/molecules/AppPageLoadNotice.vue';
import { pageLoadFailure } from '../../pwa';
import { quasarOptions } from '../../quasar.options';
import { ServerUnreachableError } from '../../services/http.client';
import { i18n } from '../../utilities/i18n';

const push = vi.fn<(address: string) => Promise<void>>();
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRouter: () => ({ push }),
}));

const NEEDS_CONNECTION =
    'The page you asked for needs an Internet connection to open. Try again once the network is back.';

describe('AppPageLoadNotice', () => {
    let wrapper: VueWrapper;

    beforeEach(() => {
        i18n.global.locale.value = 'en';
        push.mockReset();
        pageLoadFailure.value = null;
        wrapper = mount(AppPageLoadNotice, {
            attachTo: document.body,
            global: { plugins: [[Quasar, quasarOptions], i18n] },
        });
    });

    afterEach(() => {
        wrapper.unmount();
        pageLoadFailure.value = null;
    });

    it('shows nothing until a page is missing, then reads that it needs a connection', async () => {
        expect(wrapper.text()).toBe('');

        pageLoadFailure.value = { address: '/profile', error: new ServerUnreachableError('/profile') };
        await flushPromises();

        expect(wrapper.get('[role="alert"]').text()).toBe(NEEDS_CONNECTION);
    });

    it('does not blame the network when the server answers', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);

        pageLoadFailure.value = { address: '/profile', error: new TypeError('Importing a module script failed.') };
        await flushPromises();

        expect(wrapper.get('[role="alert"]').text()).toBe(
            'The page you asked for could not be opened. Try again in a few minutes.',
        );
    });

    it('tries the page that was asked for again, keeps the focus, and reads a new failure', async () => {
        pageLoadFailure.value = { address: '/profile?tab=2', error: new ServerUnreachableError('/profile') };
        await flushPromises();
        const text = wrapper.get('[role="alert"]').element;
        const button = wrapper.get('button');
        button.element.focus();
        push.mockImplementation(async () => {
            pageLoadFailure.value = { address: '/profile?tab=2', error: new ServerUnreachableError('/profile') };
            throw new TypeError('Failed to fetch dynamically imported module');
        });

        await button.trigger('click');
        await flushPromises();

        expect(push).toHaveBeenCalledExactlyOnceWith('/profile?tab=2');
        expect(wrapper.get('[role="alert"]').element).not.toBe(text);
        expect(document.activeElement).toBe(button.element);
    });
});
