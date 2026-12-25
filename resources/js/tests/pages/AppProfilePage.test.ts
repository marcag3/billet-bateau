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

const MARIE = { id: 'user-1', name: 'Marie', email: 'marie@example.com' };

let isNetworkUp: boolean;
let server: { name: string };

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
                server.name = JSON.parse(String(init.body)).name;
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
});
