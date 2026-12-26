import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { QLayout, QPageContainer, Quasar } from 'quasar';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { h } from 'vue';
import AppConfirmEmailPage from '../../pages/AppConfirmEmailPage.vue';
import { quasarOptions } from '../../quasar.options';
import { useAuthStore } from '../../store/auth.store';
import { i18n } from '../../utilities/i18n';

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

let confirmation: () => Response;
const sentTokens: string[] = [];

function openPage() {
    return mount(
        { render: () => h(QLayout, () => h(QPageContainer, () => h(AppConfirmEmailPage))) },
        { attachTo: document.body, global: { plugins: [[Quasar, quasarOptions], i18n], stubs: { RouterLink: true } } },
    );
}

enableAutoUnmount(afterEach);

beforeEach(() => {
    sentTokens.length = 0;
    confirmation = () => Response.json({ user: { ...MARIE, email: 'new@example.com', pending_email: null } });
    setActivePinia(createPinia());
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
    expect(auth.user.email).toBe('new@example.com');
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
