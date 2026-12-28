import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nextTick, reactive } from 'vue';
import AppLoginPage from '../../pages/AppLoginPage.vue';
import { countUnsentWrites } from '../../powersync/bootstrap';
import { mountPage } from '../mocks/mount-page';

const auth = reactive({ isAuthenticated: false, isPastSessionLimit: false, isSignedOutElsewhere: false, login: vi.fn() });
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

async function openPage() {
    const wrapper = mountPage(AppLoginPage, { locale: 'en' });
    await flushPromises();

    return wrapper;
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    Object.assign(auth, { isAuthenticated: false, isPastSessionLimit: false, isSignedOutElsewhere: false });
    replace.mockClear();
});

afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
});

it('says nothing more than the form on an ordinary sign-in', async () => {
    const wrapper = await openPage();

    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('not been sent yet');
    wrapper.unmount();
});

it('says why the app closed, and that unsent changes wait for the same person', async () => {
    auth.isPastSessionLimit = true;
    vi.mocked(countUnsentWrites).mockResolvedValueOnce(2);
    const wrapper = await openPage();

    expect(wrapper.get('[role="alert"]').text()).toContain('7 days');
    expect(wrapper.text()).toContain('the same person must sign in');
    wrapper.unmount();
});

it('leaves alone the local data that another tab erases while it signs out', async () => {
    auth.isSignedOutElsewhere = true;
    vi.mocked(countUnsentWrites).mockClear();
    const wrapper = await openPage();

    expect(countUnsentWrites).not.toHaveBeenCalled();
    wrapper.unmount();
});

it('returns to the page by itself when the server confirms the session', async () => {
    auth.isPastSessionLimit = true;
    const wrapper = await openPage();

    Object.assign(auth, { isAuthenticated: true, isPastSessionLimit: false });
    await nextTick();

    expect(replace).toHaveBeenCalledExactlyOnceWith('/programs/p1/control-context/control');
    wrapper.unmount();
});

it('returns to the page when another tab signed in while this one was loading', async () => {
    auth.isAuthenticated = true;
    const wrapper = await openPage();

    expect(replace).toHaveBeenCalledExactlyOnceWith('/programs/p1/control-context/control');
    wrapper.unmount();
});

it('asks Google to return to the page inside the app', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    const wrapper = await openPage();

    await wrapper.findAll('button').find((button) => button.text().includes('Google'))!.trigger('click');

    const url = new URL(String(assign.mock.calls[0]![0]), 'http://localhost');
    expect(url.searchParams.get('redirect')).toBe('/app/programs/p1/control-context/control');
    assign.mockRestore();
    wrapper.unmount();
});

it('says next to its field that an email is not one, with the other errors, and signs nobody in', async () => {
    const wrapper = await openPage();
    await wrapper.get('input[type="email"]').setValue('abc');
    await wrapper.get('input[type="password"]').setValue('');

    wrapper.get<HTMLButtonElement>('button[type="submit"]').element.click();

    await vi.waitFor(() =>
        expect(wrapper.findAll('.q-field [role="alert"]').map((message) => message.text())).toEqual([
            'Enter a valid email address.',
            'This field is required.',
        ]),
    );
    await flushPromises();
    expect(document.activeElement).toBe(wrapper.get('input[type="email"]').element);
    expect(auth.login).not.toHaveBeenCalled();
    wrapper.unmount();
});

it('says what is wrong again when the language changes', async () => {
    const wrapper = await openPage();
    const errors = () => wrapper.findAll('.q-field [role="alert"]').map((error) => error.text());
    await wrapper.get('input[type="email"]').setValue('');
    await wrapper.get('input[type="password"]').setValue('');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(errors()).toEqual(['This field is required.', 'This field is required.']));

    wrapper.vm.$i18n.locale = 'fr';

    await vi.waitFor(() => expect(errors()).toEqual(['Ce champ est requis.', 'Ce champ est requis.']));
    wrapper.unmount();
});

it('keeps the focus on the button when the password is wrong', async () => {
    let refuse = (_error: Error): void => {};
    auth.login.mockImplementation(() => new Promise((_resolve, reject) => (refuse = reject)));
    const wrapper = await openPage();
    await wrapper.get('input[type="email"]').setValue('marie@example.com');
    await wrapper.get('input[type="password"]').setValue('wrong');
    const { element: submit } = wrapper.get<HTMLButtonElement>('button[type="submit"]');
    submit.focus();
    submit.click();
    await vi.waitFor(() => expect(auth.login).toHaveBeenCalledOnce());
    await flushPromises();
    expect(submit.disabled).toBe(false);

    refuse(new Error('Wrong password'));
    await flushPromises();

    expect(wrapper.get('[role="alert"]').text()).not.toBe('');
    expect(document.activeElement).toBe(submit);
    wrapper.unmount();
});
