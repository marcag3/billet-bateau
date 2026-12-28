import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import AppUserMenu from '../../components/AppUserMenu.vue';
import { quasarOptions } from '../../quasar.options';
import { ServerUnreachableError } from '../../services/http.client';
import { i18n } from '../../utilities/i18n';
import { button, question, settleDialogs } from '../mocks/dialogs';
import { powerSyncContext } from '../mocks/powersync-context';

const { logout, replace, outboxPendingCount, countOutboxWrites } = vi.hoisted(() => ({
    logout: vi.fn<() => Promise<void>>(),
    replace: vi.fn(),
    /** What the badge shows, which may be a moment late. */
    outboxPendingCount: { value: 0 },
    countOutboxWrites: vi.fn<() => Promise<number>>(),
}));

const authStore = reactive({
    isAuthenticated: true,
    requiresReauthentication: false,
    user: { name: 'Marie Tremblay' },
    logout,
});

vi.mock('../../store/auth.store', () => ({ useAuthStore: () => authStore }));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext({ outboxPendingCount, countOutboxWrites }),
}));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRouter: () => ({ replace }),
}));

const OUT_OF_REACH = 'the server is out of reach. You are still signed in on this device.';

let wrapper: VueWrapper;

async function chooseDisconnect(): Promise<void> {
    await wrapper.get('button').trigger('click');
    await settleDialogs();
    [...document.querySelectorAll<HTMLElement>('.q-menu .q-item')]
        .find((item) => item.textContent?.includes('Disconnect'))
        ?.click();
    await settleDialogs();
}

const messages = () =>
    [...document.querySelectorAll('.q-notification[role="alert"]')].map((message) => message.textContent).join();

beforeEach(() => {
    vi.useFakeTimers();
    logout.mockReset().mockResolvedValue();
    replace.mockReset();
    outboxPendingCount.value = 0;
    countOutboxWrites.mockReset().mockImplementation(async () => outboxPendingCount.value);
    authStore.requiresReauthentication = false;
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    wrapper = mount(AppUserMenu, {
        attachTo: document.body,
        global: { plugins: [[Quasar, quasarOptions], i18n] },
    });
});

afterEach(async () => {
    wrapper.unmount();
    // Notifications live outside the component, for as long as their timer.
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('signing out from the user menu', () => {
    it('goes to the login page once the server confirmed', async () => {
        await chooseDisconnect();

        expect(replace).toHaveBeenCalledWith({ name: 'login' });
        expect(messages()).toBe('');
    });

    it.each([
        ['the server is out of reach', new ServerUnreachableError('/logout'), OUT_OF_REACH],
        ['the server fails', new Error('500'), 'the server had a problem. You are still signed in on this device.'],
    ])('says that the person is still signed in when %s', async (_name, error, expected) => {
        logout.mockRejectedValue(error);

        await chooseDisconnect();

        expect(messages()).toContain(expected);
        expect(replace).not.toHaveBeenCalled();
    });

    it('takes back its message when the server says that the session was closed after all', async () => {
        logout.mockRejectedValue(new ServerUnreachableError('/logout'));
        await chooseDisconnect();

        authStore.requiresReauthentication = true;
        await settleDialogs();

        expect(messages()).toBe('');
    });

    it('does not ask to accept a loss without a network, and says that the writes are kept', async () => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        outboxPendingCount.value = 2;

        await chooseDisconnect();

        expect(question()).toBeNull();
        expect(logout).not.toHaveBeenCalled();
        expect(messages()).toContain(OUT_OF_REACH);
        expect(messages()).toContain('Your unsent changes are kept.');
    });

    it('asks before it loses the waiting writes, and says that they are kept when it fails', async () => {
        outboxPendingCount.value = 1;
        logout.mockRejectedValue(new ServerUnreachableError('/logout'));

        await chooseDisconnect();
        expect(question()?.textContent).toContain('Changes have not been sent yet and will be lost');
        expect(logout).not.toHaveBeenCalled();

        button('Disconnect').click();
        await settleDialogs();

        expect(logout).toHaveBeenCalledOnce();
        expect(messages()).toContain('Your unsent changes are kept.');
    });

    it.each([
        ['a write that the badge does not count yet', async () => 1],
        ['a queue that cannot be read', () => Promise.reject(new Error('locked'))],
    ])('asks before it loses %s', async (_name, count) => {
        countOutboxWrites.mockImplementation(count);

        await chooseDisconnect();

        expect(question()?.textContent).toContain('Changes have not been sent yet and will be lost');
        expect(logout).not.toHaveBeenCalled();
    });

    it('shows that it waits, and ignores a second request meanwhile', async () => {
        let fail: (error: Error) => void = () => undefined;
        logout.mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));

        await chooseDisconnect();
        expect(wrapper.find('.q-spinner').exists()).toBe(true);
        await chooseDisconnect();
        expect(logout).toHaveBeenCalledOnce();

        fail(new ServerUnreachableError('/logout'));
        await flushPromises();
        expect(wrapper.find('.q-spinner').exists()).toBe(false);

        logout.mockResolvedValue();
        await chooseDisconnect();
        expect(replace).toHaveBeenCalledOnce();
    });
});
