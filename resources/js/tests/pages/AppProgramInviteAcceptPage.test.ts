import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import AppProgramInviteAcceptPage from '../../pages/AppProgramInviteAcceptPage.vue';
import fr from '../../utilities/locales/fr';
import { button } from '../mocks/dialogs';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext({ teardownAppPowerSync: async () => {} }) }));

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

async function openInvitation() {
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/invite/:token', component: { render: () => null } },
            { path: '/login', name: 'login', component: { render: () => null } },
            { path: '/programs', name: 'programs.list', component: { render: () => null } },
        ],
    });
    await router.push(`/invite/${'a'.repeat(64)}`);
    const page = mountPage(AppProgramInviteAcceptPage, { router });
    await flushPromises();
    vi.mocked(fetch).mockClear();

    return page;
}

const errorOf = (field: Element) => field.closest('.q-field')?.querySelector('[role="alert"]')?.textContent;

it('shows every missing field of the new account at once, and goes to the first', async () => {
    await openInvitation();

    button(fr.programsInvite.acceptButton).click();

    const fields = [...document.querySelectorAll('form input')];
    expect(fields).toHaveLength(3);
    await vi.waitFor(() => expect(document.activeElement).toBe(fields[0]));
    expect(fields.map(errorOf)).toEqual(Array(3).fill(fr.programsInvite.fieldRequired));
    expect(fetch).not.toHaveBeenCalled();
});

it('keeps a name that is too long on screen, and says the limit until it is shorter', async () => {
    const page = await openInvitation();
    const [name, password, confirmation] = page.findAll<HTMLInputElement>('form input');
    await name.setValue('é'.repeat(256));
    await password.setValue('secret-password');
    await confirmation.setValue('secret-password');

    button(fr.programsInvite.acceptButton).click();
    await vi.waitFor(() => expect(errorOf(name.element)).toBe('Trop long : 255 caractères au maximum.'));
    expect(name.element.value).toBe('é'.repeat(256));
    expect(fetch).not.toHaveBeenCalled();

    await name.setValue(` ${'é'.repeat(255)} `);
    button(fr.programsInvite.acceptButton).click();
    await vi.waitFor(() =>
        expect(fetch).toHaveBeenCalledWith(
            expect.stringContaining('/invite'),
            expect.objectContaining({ body: expect.stringContaining(`"name":"${'é'.repeat(255)}"`) }),
        ),
    );
});
