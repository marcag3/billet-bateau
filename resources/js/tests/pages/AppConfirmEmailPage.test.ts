import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AppConfirmEmailPage from '../../pages/AppConfirmEmailPage.vue';
import { AUTH_MARKER_STORAGE_KEY } from '../../store/auth-marker';
import { useAuthStore } from '../../store/auth.store';
import { mountPage } from '../mocks/mount-page';

vi.mock('../../powersync/bootstrap', () => ({
    bootstrapAppPowerSync: vi.fn(async () => undefined),
    teardownAppPowerSync: vi.fn(async () => undefined),
}));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { token: 'the-token' }, fullPath: '/confirm-email/the-token' }),
    useRouter: () => ({ replace: vi.fn() }),
}));

const MARIE = { id: 'user-1', name: 'Marie', email: 'marie@example.com', pending_email: 'new@example.com' };

let confirmation: () => Response | Promise<Response>;
const sentTokens: string[] = [];

function openPage() {
    return mountPage(AppConfirmEmailPage, { locale: 'en' });
}

enableAutoUnmount(afterEach);

beforeEach(() => {
    sentTokens.length = 0;
    confirmation = () => Response.json({ user: { ...MARIE, email: 'new@example.com', pending_email: null } });
    vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init?: RequestInit) => {
            if (init?.method !== 'POST') {
                return Response.json({});
            }
            sentTokens.push(JSON.parse(String(init.body)).token);

            return confirmation();
        }),
    );
});

afterEach(() => {
    vi.unstubAllGlobals();
});

it('changes the address only when the person presses the button', async () => {
    const auth = useAuthStore();
    auth.markAuthenticated(MARIE);
    const page = openPage();
    await flushPromises();
    expect(page.text()).toContain('new@example.com will replace marie@example.com');
    expect(sentTokens).toEqual([]);

    await page.get('button').trigger('click');
    await flushPromises();

    expect(sentTokens).toEqual(['the-token']);
    expect(page.text()).toContain('is now new@example.com');
    expect(auth.user?.email).toBe('new@example.com');
});

it('says why the server refused the link, and leads back to the profile', async () => {
    useAuthStore().markAuthenticated(MARIE);
    confirmation = () => Response.json({ message: 'x', errors: { email: ['Taken.'] } }, { status: 422 });
    const page = openPage();

    await page.get('button').trigger('click');
    await flushPromises();

    expect(page.text()).toContain('Taken.');
    expect(page.text()).toContain('Open my profile');
    expect(page.text()).not.toContain('Confirm this address');
});

it('names the signed-in account when no address waits for it', () => {
    useAuthStore().markAuthenticated({ ...MARIE, pending_email: null });

    const page = openPage();

    expect(page.text()).toContain('No new address is waiting for the account marie@example.com');
    expect(page.text()).toContain('Switch account');
});

it('does not take the account of the person before for the one signed in now when the answer comes late', async () => {
    const auth = useAuthStore();
    auth.markAuthenticated(MARIE);
    const response = confirmation();
    let answer: (response: Response) => void = () => undefined;
    confirmation = () => new Promise((resolve) => (answer = resolve));
    const page = openPage();
    await page.get('button').trigger('click');
    await flushPromises();

    auth.markAuthenticated({ id: 'user-2', name: 'Luc', email: 'luc@example.com', pending_email: null });
    answer(await response);
    await flushPromises();

    expect(auth.user?.name).toBe('Luc');
    expect(window.localStorage.getItem(AUTH_MARKER_STORAGE_KEY)).toBe('user-2');
    expect(page.text()).not.toContain('is now');
});
