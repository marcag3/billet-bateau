import { flushPromises, mount } from '@vue/test-utils';
import { Quasar, Screen } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, reactive, ref } from 'vue';
import AppLayout from '../../layouts/AppLayout.vue';
import { quasarOptions } from '../../quasar.options';
import { i18n } from '../../utilities/i18n';

const isProgramWorkspace = ref(true);
const currentContext = ref('control');
const onSwitchContext = vi.fn(async (context: string) => {
    currentContext.value = context;
});
const labels: Record<string, string> = { edit: 'Edit', control: 'Control' };

vi.mock('../../composables/useProgramWorkspaceLayout', () => ({
    useProgramWorkspaceLayout: () => ({
        isProgramWorkspace,
        workspaceProgramName: ref('Lake tours'),
        workspaceProgramBannerUrl: ref(''),
        contextSwitcherOptions: ref(
            Object.entries(labels).map(([value, label]) => ({ value, label, icon: 'edit' })),
        ),
        currentContext,
        currentContextLabel: computed(() => labels[currentContext.value]),
        onSwitchContext,
    }),
}));
const auth = reactive({
    isAuthenticated: true,
    requiresReauthentication: false,
    isPastSessionLimit: false,
    isSignedOutElsewhere: false,
    sessionDeadline: null as number | null,
    canAccessProtectedRoute: () => !auth.isPastSessionLimit && !auth.isSignedOutElsewhere,
});
const push = vi.fn();
vi.mock('../../store/auth.store', () => ({ useAuthStore: () => auth }));
vi.mock('../../store/app-layout.store', () => ({ useAppLayoutStore: () => ({ pageLayoutOverrides: null }) }));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRouter: () => ({
        push,
        currentRoute: ref({ fullPath: '/programs/p1/control-context/control', meta: { requiresAuth: true } }),
    }),
}));

const headerStub = { props: ['onDarkHeader'], render: () => null };

async function mountLayout(isPhone: boolean) {
    const wrapper = mount(AppLayout, {
        attachTo: document.body,
        global: {
            plugins: [[Quasar, quasarOptions], i18n],
            stubs: { AppSyncToolbarMenu: true, AppLanguageSwitcher: headerStub, AppUserMenu: headerStub, RouterView: true },
        },
    });
    Screen.lt.md = isPhone;
    await flushPromises();

    return wrapper;
}

describe('AppLayout contexts', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        isProgramWorkspace.value = true;
        currentContext.value = 'control';
        onSwitchContext.mockClear();
    });

    afterEach(() => {
        // QLayout keeps its animation timer after unmount: it would fire once `document` is gone.
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
        Screen.lt.md = false;
    });

    it('names the switcher after the current context', async () => {
        const wrapper = await mountLayout(true);

        const switcher = wrapper.get('.app-toolbar-title button');
        expect(switcher.text()).toContain('Control');
        expect(switcher.attributes('aria-label')).toBe('Control: switch workspace context');
        wrapper.unmount();
    });

    it('lists the contexts of the switcher in the drawer of a phone, and marks the current one', async () => {
        const wrapper = await mountLayout(true);

        const items = wrapper.findAll('.q-drawer nav [role="button"]');
        expect(items.map((item) => item.get('.q-item__section--main').text())).toEqual(['Edit', 'Control']);
        expect(items.map((item) => item.attributes('aria-current'))).toEqual([undefined, 'true']);
        wrapper.unmount();
    });

    it('switches from the drawer, closes it, and moves the focus to the switcher', async () => {
        const wrapper = await mountLayout(true);
        const drawer = wrapper.getComponent({ name: 'QDrawer' });
        expect(drawer.props('modelValue')).toBe(true);

        await wrapper.get('.q-drawer nav [role="button"]').trigger('click');
        await flushPromises();

        expect(onSwitchContext).toHaveBeenCalledExactlyOnceWith('edit');
        expect(drawer.props('modelValue')).toBe(false);
        expect(document.activeElement?.getAttribute('aria-label')).toBe('Edit: switch workspace context');
        wrapper.unmount();
    });

    it('leaves the contexts out of the drawer on a wide screen', async () => {
        const wrapper = await mountLayout(false);

        expect(wrapper.find('.q-drawer').exists()).toBe(true);
        expect(wrapper.findAll('.q-drawer nav').map((nav) => nav.attributes('aria-label'))).toEqual(['Program pages']);
        wrapper.unmount();
    });

    it('shows no context outside a program', async () => {
        isProgramWorkspace.value = false;
        const wrapper = await mountLayout(true);

        expect(wrapper.find('.app-toolbar-title button').exists()).toBe(false);
        expect(wrapper.find('nav').exists()).toBe(false);
        wrapper.unmount();
    });
});

describe('AppLayout without the server', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        Object.assign(auth, {
            isPastSessionLimit: false,
            isSignedOutElsewhere: false,
            requiresReauthentication: false,
            sessionDeadline: null,
        });
        push.mockClear();
    });

    afterEach(() => {
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
    });

    it('announces the deadline, and stops once the session is confirmed', async () => {
        const wrapper = await mountLayout(false);
        expect(wrapper.find('[role="alert"]').exists()).toBe(false);

        auth.sessionDeadline = new Date(2026, 6, 8, 14, 5).getTime();
        await flushPromises();
        expect(wrapper.get('[role="alert"]').text()).toContain('Connect this device to the Internet before Jul 8, 2026');

        auth.sessionDeadline = null;
        await flushPromises();
        expect(wrapper.find('[role="alert"]').exists()).toBe(false);
        wrapper.unmount();
    });

    it('offers to sign in again, in the language of the app, when the session expired', async () => {
        const wrapper = await mountLayout(false);

        auth.requiresReauthentication = true;
        await flushPromises();
        expect(wrapper.get('[role="alert"]').text()).toContain('Your session expired. Please sign in again.');
        expect(wrapper.find('router-view-stub').exists()).toBe(true);
        expect(push).not.toHaveBeenCalled();

        i18n.global.locale.value = 'fr';
        await flushPromises();
        expect(wrapper.get('[role="alert"]').text()).toContain('Votre session a expiré. Veuillez vous reconnecter.');
        i18n.global.locale.value = 'en';
        wrapper.unmount();
    });

    it.each([
        ['at the limit', 'isPastSessionLimit'],
        ['after a sign-out in another tab', 'isSignedOutElsewhere'],
    ] as const)('takes the page off the screen %s, then asks to sign in', async (_name, reason) => {
        const wrapper = await mountLayout(false);
        expect(wrapper.find('router-view-stub').exists()).toBe(true);

        auth[reason] = true;
        await flushPromises();

        expect(wrapper.find('router-view-stub').exists()).toBe(false);
        expect(wrapper.find('.q-drawer').exists()).toBe(false);
        expect(push).toHaveBeenCalledExactlyOnceWith({
            name: 'login',
            query: { redirect: '/programs/p1/control-context/control' },
        });
        wrapper.unmount();
    });
});
