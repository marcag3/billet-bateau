import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive, ref } from 'vue';
import AppLoginPage from '../../pages/AppLoginPage.vue';
import { countUnsentWrites } from '../../powersync/bootstrap';
import { persistAuthMarker, readSessionChange, recordSessionChangeAfterReturn, recordSignOut } from '../../store/auth-marker';
import en from '../../utilities/locales/en';
import { button, pressEscape, question, settleDialogs } from '../mocks/dialogs';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

type SignedInUser = { name: string; email: string };

const noSession = {
    isAuthenticated: false,
    isPastSessionLimit: false,
    isClosedByOtherTab: false,
    user: null as SignedInUser | null,
    /** The app is open without the server. */
    isOpenOffline: false,
};
const auth = reactive({
    ...noSession,
    login: vi.fn(),
    localUserId: (): string | null => (auth.isAuthenticated || auth.isOpenOffline ? 'marie' : null),
    canAccessProtectedRoute: (): boolean => auth.isAuthenticated || auth.isOpenOffline,
});
const marieIsSignedIn = { isAuthenticated: true, user: { name: 'Marie', email: 'marie@example.com' } };
const requestedPage = '/programs/p1/control-context/control';
const route = reactive({ query: {} as Record<string, string> });
const outboxPendingCount = ref(0);
const replace = vi.fn(async () => undefined);
const resolve = (path: string) => ({ href: `/app${path}` });

vi.mock('../../store/auth.store', () => ({ useAuthStore: () => auth }));
vi.mock('../../powersync/bootstrap', () => ({ countUnsentWrites: vi.fn(async () => 0) }));
vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext({ outboxPendingCount }) }));
vi.mock('../../utilities/auth-config', () => ({ getAppAuthConfig: () => ({ google_oauth_enabled: true }) }));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => route,
    useRouter: () => ({ replace, resolve }),
}));

async function openPage() {
    const wrapper = mountPage(AppLoginPage, { locale: 'en' });
    await flushPromises();

    return wrapper;
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    Object.assign(auth, noSession);
    route.query = { redirect: requestedPage };
    replace.mockClear();
    auth.login.mockReset();
    outboxPendingCount.value = 0;
    vi.mocked(countUnsentWrites).mockReset().mockResolvedValue(0);
});

afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    window.localStorage.clear();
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
    recordSignOut();
    auth.isClosedByOtherTab = true;
    vi.mocked(countUnsentWrites).mockClear();
    const wrapper = await openPage();

    expect(countUnsentWrites).not.toHaveBeenCalled();
    wrapper.unmount();
});

it('counts the unsent changes of whoever signed in from another tab, and asks before a sign-in erases them', async () => {
    persistAuthMarker('luc');
    auth.isClosedByOtherTab = true;
    vi.mocked(countUnsentWrites).mockResolvedValue(2);
    const wrapper = await openPage();
    expect(wrapper.text()).toContain('not been sent yet');

    await wrapper.get('input[type="email"]').setValue('marie@example.com');
    await wrapper.get('input[type="password"]').setValue('password');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(question()?.textContent).toContain(en.auth.openSession.unsentChanges));

    expect(auth.login).not.toHaveBeenCalled();
    pressEscape();
    await settleDialogs();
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

it.each([
    ['google_account_not_found', en.auth.googleAccountNotFound],
    ['google_account_not_linked', en.auth.googleAccountNotLinked],
    ['google_failed', en.auth.googleFailed],
    ['google_denied', en.auth.googleDenied],
])('says why Google opened no session, and whose is still open: %s', async (error, message) => {
    Object.assign(auth, marieIsSignedIn);
    route.query = { error };
    const wrapper = await openPage();

    expect(wrapper.text()).toContain(message);
    expect(wrapper.text()).toContain('A session is still open on this device: Marie.');
    // Without the error, which a page load would bring back. The page stays.
    expect(replace).toHaveBeenCalledExactlyOnceWith({ query: {} });

    route.query = {};
    await nextTick();
    expect(wrapper.text()).toContain(message);
    wrapper.unmount();
});

it('keeps the page to open when it takes the outcome out of the address', async () => {
    route.query = { reset: 'success', redirect: requestedPage };
    const wrapper = await openPage();

    expect(replace).toHaveBeenCalledExactlyOnceWith({ query: { redirect: requestedPage } });
    route.query = { redirect: requestedPage };
    await nextTick();
    expect(wrapper.text()).toContain(en.auth.passwordResetSuccess);
    wrapper.unmount();
});

it('opens the app of the person before only when asked', async () => {
    Object.assign(auth, marieIsSignedIn);
    const wrapper = await openPage();
    expect(replace).not.toHaveBeenCalled();

    button('Continue as Marie').click();

    expect(replace).toHaveBeenCalledExactlyOnceWith(requestedPage);
    wrapper.unmount();
});

it('leads back to the app that is open without the server, which does not know the name', async () => {
    auth.isOpenOffline = true;
    const wrapper = await openPage();
    expect(wrapper.text()).toContain(en.auth.openSession.unnamed);

    // The server confirms: whoever is there still chooses.
    Object.assign(auth, { ...marieIsSignedIn, isOpenOffline: false });
    await nextTick();
    expect(replace).not.toHaveBeenCalled();

    button('Continue as Marie').click();
    expect(replace).toHaveBeenCalledExactlyOnceWith(requestedPage);
    wrapper.unmount();
});

it('does not open the app of the person before while someone else signs in', async () => {
    auth.isPastSessionLimit = true;
    const wrapper = await openPage();
    await wrapper.get('input[type="email"]').setValue('luc@example.com');

    Object.assign(auth, { ...marieIsSignedIn, isPastSessionLimit: false });
    await nextTick();

    expect(replace).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('A session is still open on this device: Marie.');
    wrapper.unmount();
});

it('no longer says that changes wait once the open session sent them', async () => {
    Object.assign(auth, marieIsSignedIn);
    outboxPendingCount.value = 2;
    vi.mocked(countUnsentWrites).mockResolvedValueOnce(2);
    const wrapper = await openPage();
    expect(wrapper.text()).toContain(en.auth.unsentChangesWaiting);

    outboxPendingCount.value = 0;
    await flushPromises();

    expect(wrapper.text()).not.toContain(en.auth.unsentChangesWaiting);
    wrapper.unmount();
});

describe('changes of the open session that are not sent yet', () => {
    async function openPageWithUnsentChanges() {
        Object.assign(auth, marieIsSignedIn);
        vi.mocked(countUnsentWrites).mockResolvedValue(2);
        const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
        const wrapper = await openPage();

        return {
            wrapper,
            assign,
            async signInAs(email: string) {
                await wrapper.get('input[type="email"]').setValue(email);
                await wrapper.get('input[type="password"]').setValue('secret');
                button(en.auth.signIn).click();
                await settleDialogs();
            },
            async signInWithGoogle() {
                button(en.auth.continueWithGoogle).click();
                await settleDialogs();
            },
        };
    }

    it('are erased by the account of someone else only once accepted, and asked about once', async () => {
        const { wrapper, signInAs } = await openPageWithUnsentChanges();
        auth.login.mockRejectedValueOnce(new Error('Wrong password'));

        await signInAs('luc@example.com');
        expect(question()!.textContent).toContain(en.auth.openSession.unsentChanges);
        expect(auth.login).not.toHaveBeenCalled();
        button(en.auth.openSession.keepChanges).click();
        await settleDialogs();
        expect(question()).toBeNull();
        expect(auth.login).not.toHaveBeenCalled();

        await signInAs('luc@example.com');
        button(en.auth.openSession.signInAnyway).click();
        await settleDialogs();
        expect(auth.login).toHaveBeenCalledOnce();

        // The password was wrong: the answer still holds.
        await signInAs('luc@example.com');
        expect(question()).toBeNull();
        expect(auth.login).toHaveBeenCalledTimes(2);
        wrapper.unmount();
    });

    it('keep the browser from leaving for Google, which may choose another account', async () => {
        const { wrapper, assign, signInWithGoogle } = await openPageWithUnsentChanges();

        await signInWithGoogle();
        expect(question()!.textContent).toContain(en.auth.openSession.unsentChanges);
        pressEscape();
        await settleDialogs();
        expect(assign).not.toHaveBeenCalled();

        await signInWithGoogle();
        button(en.auth.openSession.signInAnyway).click();
        await settleDialogs();
        expect(assign).toHaveBeenCalledOnce();
        assign.mockRestore();
        wrapper.unmount();
    });

    it('are not in danger when the same person signs in', async () => {
        const { wrapper, signInAs } = await openPageWithUnsentChanges();

        await signInAs(' Marie@Example.com ');

        expect(question()).toBeNull();
        expect(auth.login).toHaveBeenCalledOnce();
        wrapper.unmount();
    });

    it('are asked about when they cannot be counted', async () => {
        const { wrapper, signInAs } = await openPageWithUnsentChanges();
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        vi.mocked(countUnsentWrites).mockRejectedValue(new Error('Closed'));

        await signInAs('luc@example.com');

        expect(question()).not.toBeNull();
        wrapper.unmount();
        vi.mocked(console.error).mockRestore();
    });

    it('keep the banner alone once the session expired: the same person usually comes back', async () => {
        const { wrapper, signInAs } = await openPageWithUnsentChanges();
        Object.assign(auth, noSession);

        await signInAs('luc@example.com');

        expect(wrapper.text()).toContain(en.auth.unsentChangesWaiting);
        expect(question()).toBeNull();
        expect(auth.login).toHaveBeenCalledOnce();
        wrapper.unmount();
    });

    it('raise no question about a sign-in that cannot happen without network', async () => {
        const { wrapper, signInAs } = await openPageWithUnsentChanges();
        const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

        await signInAs('luc@example.com');

        expect(question()).toBeNull();
        expect(auth.login).not.toHaveBeenCalled();
        expect(wrapper.text()).toContain(en.connection.serverUnreachable);
        onLine.mockRestore();
        wrapper.unmount();
    });
});

it('tells the other tabs that the session may have changed, once the page comes back from Google', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    const wrapper = await openPage();
    recordSessionChangeAfterReturn();
    const before = readSessionChange();

    await wrapper.findAll('button').find((button) => button.text().includes('Google'))!.trigger('click');
    expect(readSessionChange()).toBe(before);

    recordSessionChangeAfterReturn();
    const afterReturn = readSessionChange();
    expect(afterReturn).not.toBe(before);
    recordSessionChangeAfterReturn();
    expect(readSessionChange()).toBe(afterReturn);
    assign.mockRestore();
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
