import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import AppProgramInviteAcceptPage from '../../pages/AppProgramInviteAcceptPage.vue';
import fr from '../../utilities/locales/fr';
import { button } from '../mocks/dialogs';
import { mountPage } from '../mocks/mount-page';

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => ({}) }));

enableAutoUnmount(afterEach);

beforeEach(() => {
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => Response.json({ valid: true, data: { program_name: 'Rabaska', email: 'marie@example.com' } })),
    );
});

afterEach(() => {
    vi.unstubAllGlobals();
});

it('shows every missing field of the new account at once, and goes to the first', async () => {
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/invite/:token', component: { render: () => null } },
            { path: '/login', name: 'login', component: { render: () => null } },
        ],
    });
    await router.push(`/invite/${'a'.repeat(64)}`);
    mountPage(AppProgramInviteAcceptPage, { router });
    await flushPromises();
    vi.mocked(fetch).mockClear();

    button(fr.programsInvite.acceptButton).click();

    const fields = [...document.querySelectorAll('form input')];
    expect(fields).toHaveLength(3);
    await vi.waitFor(() => expect(document.activeElement).toBe(fields[0]));
    expect(fields.map((field) => field.closest('.q-field')?.querySelector('[role="alert"]')?.textContent)).toEqual(
        Array(3).fill(fr.programsInvite.fieldRequired),
    );
    expect(fetch).not.toHaveBeenCalled();
});
