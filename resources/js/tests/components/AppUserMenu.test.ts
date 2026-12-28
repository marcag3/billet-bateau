import { flushPromises, mount } from '@vue/test-utils';
import { Quasar, Screen } from 'quasar';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AppUserMenu from '../../components/AppUserMenu.vue';
import { quasarOptions } from '../../quasar.options';
import { i18n } from '../../utilities/i18n';
import { powerSyncContext } from '../mocks/powersync-context';

const signedIn = { isAuthenticated: true, offlineOwnerId: null, user: { name: 'Marie-Christine Tremblay' } };
const auth = vi.hoisted(() => ({ store: {} as Record<string, unknown> }));

vi.mock('../../store/auth.store', () => ({ useAuthStore: () => auth.store }));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext({ outboxPendingCount: { value: 0 } }),
}));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRouter: () => ({ replace: vi.fn() }),
}));

async function openMenu(isPhone: boolean, store: Record<string, unknown> = signedIn) {
    auth.store = store;
    const wrapper = mount(AppUserMenu, {
        attachTo: document.body,
        global: { plugins: [[Quasar, quasarOptions], i18n] },
    });
    Screen.lt.sm = isPhone;
    await flushPromises();
    const button = wrapper.get('button');
    await button.trigger('click');
    await flushPromises();

    return { wrapper, button, menu: document.querySelector('.q-menu') };
}

afterEach(() => {
    Screen.lt.sm = false;
});

describe('AppUserMenu', () => {
    it('shows only the avatar on a phone, and the name in its menu', async () => {
        const { wrapper, button, menu } = await openMenu(true);

        expect(button.get('.q-avatar [data-initials]').attributes('data-initials')).toBe('MT');
        expect(button.text()).not.toContain('Marie-Christine');
        expect(button.attributes('aria-label')).toBe('Marie-Christine Tremblay: user menu');
        expect(menu?.textContent).toContain('Marie-Christine Tremblay');
        wrapper.unmount();
    });

    it('shows the name in the button on a wider screen, and does not repeat it in the menu', async () => {
        const { wrapper, button, menu } = await openMenu(false);

        expect(button.text()).toContain('Marie-Christine Tremblay');
        expect(button.attributes('aria-label')).toBe('Marie-Christine Tremblay: user menu');
        expect(menu?.textContent).not.toContain('Marie-Christine Tremblay');
        wrapper.unmount();
    });

    it('stays after a start without the server, when nobody can tell the name', async () => {
        const { wrapper, button, menu } = await openMenu(false, {
            isAuthenticated: false,
            offlineOwnerId: 'user-1',
            user: null,
        });

        expect(button.attributes('aria-label')).toBe('Profile: user menu');
        expect(menu?.textContent).toContain('Disconnect');
        wrapper.unmount();
    });
});
