import { flushPromises, mount } from '@vue/test-utils';
import { QLayout, QPageContainer, Quasar } from 'quasar';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nextTick, reactive } from 'vue';
import AppLoginPage from '../../pages/AppLoginPage.vue';
import { countUnsentWrites } from '../../powersync/bootstrap';
import { quasarOptions } from '../../quasar.options';
import { i18n } from '../../utilities/i18n';

const auth = reactive({ isAuthenticated: false, isPastSessionLimit: false, login: vi.fn() });
const replace = vi.fn(async () => undefined);
const resolve = (path: string) => ({ href: `/app${path}` });

vi.mock('../../store/auth.store', () => ({ useAuthStore: () => auth }));
vi.mock('../../powersync/bootstrap', () => ({ countUnsentWrites: vi.fn(async () => 0) }));
vi.mock('../../utilities/auth-config', () => ({ getAppAuthConfig: () => ({ google_oauth_enabled: true }) }));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ query: { redirect: '/programs/p1/control-context/control' } }),
    useRouter: () => ({ replace, resolve }),
}));

async function mountPage() {
    const wrapper = mount(
        { components: { QLayout, QPageContainer, AppLoginPage }, template: '<q-layout><q-page-container><AppLoginPage /></q-page-container></q-layout>' },
        { attachTo: document.body, global: { plugins: [[Quasar, quasarOptions], i18n], stubs: { RouterLink: true } } },
    );
    await flushPromises();

    return wrapper;
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    Object.assign(auth, { isAuthenticated: false, isPastSessionLimit: false });
    replace.mockClear();
});

afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
});

it('says nothing more than the form on an ordinary sign-in', async () => {
    const wrapper = await mountPage();

    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('not been sent yet');
    wrapper.unmount();
});

it('says why the app closed, and that unsent changes wait for the same person', async () => {
    auth.isPastSessionLimit = true;
    vi.mocked(countUnsentWrites).mockResolvedValueOnce(2);
    const wrapper = await mountPage();

    expect(wrapper.get('[role="alert"]').text()).toContain('7 days');
    expect(wrapper.text()).toContain('the same person must sign in');
    wrapper.unmount();
});

it('returns to the page by itself when the server confirms the session', async () => {
    auth.isPastSessionLimit = true;
    const wrapper = await mountPage();

    Object.assign(auth, { isAuthenticated: true, isPastSessionLimit: false });
    await nextTick();

    expect(replace).toHaveBeenCalledExactlyOnceWith('/programs/p1/control-context/control');
    wrapper.unmount();
});

it('asks Google to return to the page inside the app', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    const wrapper = await mountPage();

    await wrapper.findAll('button').find((button) => button.text().includes('Google'))!.trigger('click');

    const url = new URL(String(assign.mock.calls[0]![0]), 'http://localhost');
    expect(url.searchParams.get('redirect')).toBe('/app/programs/p1/control-context/control');
    assign.mockRestore();
    wrapper.unmount();
});
