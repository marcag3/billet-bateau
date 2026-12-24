import { flushPromises, mount } from '@vue/test-utils';
import { Quasar, Screen } from 'quasar';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AppUserMenu from '../../components/AppUserMenu.vue';
import { quasarOptions } from '../../quasar.options';
import { i18n } from '../../utilities/i18n';

vi.mock('../../store/auth.store', () => ({
    useAuthStore: () => ({ isAuthenticated: true, user: { name: 'Marie-Christine Tremblay' } }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => ({ outboxPendingCount: { value: 0 } }),
}));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRouter: () => ({ replace: vi.fn() }),
}));

async function openMenu(isPhone: boolean) {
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
    document.body.innerHTML = '';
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
});
