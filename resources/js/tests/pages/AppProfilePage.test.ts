import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { QLayout, QPageContainer, Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h } from 'vue';
import AppProfilePage from '../../pages/AppProfilePage.vue';
import { quasarOptions } from '../../quasar.options';
import { useAuthStore } from '../../store/auth.store';
import { i18n } from '../../utilities/i18n';

vi.mock('../../powersync/bootstrap', () => ({
    bootstrapAppPowerSync: vi.fn(async () => undefined),
    teardownAppPowerSync: vi.fn(async () => undefined),
}));

const MARIE = { id: 'user-1', name: 'Marie', email: 'marie@example.com', pending_email: null };

let isNetworkUp: boolean;
let server: { name: string; pending_email?: string };

function openPage() {
    return mount(
        { render: () => h(QLayout, () => h(QPageContainer, () => h(AppProfilePage))) },
        { attachTo: document.body, global: { plugins: [[Quasar, quasarOptions], i18n] } },
    );
}

enableAutoUnmount(afterEach);

beforeEach(() => {
    isNetworkUp = true;
    server = { name: 'Marie' };
    setActivePinia(createPinia());
    vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init?: RequestInit) => {
            if (!isNetworkUp) {
                throw new TypeError('Failed to fetch');
            }
            if (init?.method === 'PUT') {
                const { name, email } = JSON.parse(String(init.body));
                server = { name, ...(email !== MARIE.email && { pending_email: email }) };
            }

            return Response.json({ user: { ...MARIE, ...server } });
        }),
    );
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('AppProfilePage', () => {
    it('shows no empty profile after a start without the server, and fills it when the network returns', async () => {
        isNetworkUp = false;
        useAuthStore().$patch({ offlineOwnerId: MARIE.id, hasAuthenticatedBefore: true });
        const page = openPage();
        await flushPromises();

        expect(page.get('[role="alert"]').text()).toContain('This page needs a connection');
        expect(page.find('input').exists()).toBe(false);

        isNetworkUp = true;
        window.dispatchEvent(new Event('online'));
        await flushPromises();

        expect(page.findAll('input').map((input) => input.element.value).slice(0, 2)).toEqual([
            'Marie',
            'marie@example.com',
        ]);
    });

    it('keeps the name being typed when the session is checked again', async () => {
        const auth = useAuthStore();
        auth.markAuthenticated(MARIE);
        const page = openPage();
        await page.get('input').setValue('Marie-Christine');

        await auth.verifySession();
        await flushPromises();

        expect(page.get('input').element.value).toBe('Marie-Christine');
    });

    it('takes what the server knows when nobody is typing', async () => {
        const auth = useAuthStore();
        auth.markAuthenticated(MARIE);
        const page = openPage();
        server.name = 'Marie T.';

        await auth.verifySession();
        await flushPromises();

        expect(page.get('input').element.value).toBe('Marie T.');
    });

    it('keeps the current address on screen while the new one waits for its confirmation', async () => {
        useAuthStore().markAuthenticated(MARIE);
        const page = openPage();
        await page.get('input[type="email"]').setValue('new@example.com');
        await page.get('input[autocomplete="current-password"]').setValue('secret');

        await page.get('form').trigger('submit');

        await vi.waitFor(() => expect(page.text()).toContain('open the link sent to new@example.com'));
        expect(page.get<HTMLInputElement>('input[type="email"]').element.value).toBe('marie@example.com');
    });
});
