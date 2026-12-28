import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import AppProgramInviteAcceptPage from '../../pages/AppProgramInviteAcceptPage.vue';
import { useAuthStore } from '../../store/auth.store';
import { setLocale } from '../../utilities/i18n';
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
    setLocale('en');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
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

    return Object.assign(page, { router });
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

const MARIE = { id: 'user-1', name: 'Marie', email: 'marie@example.com', pending_email: null };

/** The invitation is there, and this is what becomes of its acceptance. */
function serverAnswers(acceptance: () => Response) {
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init: RequestInit = {}) => {
            if (init.method === 'POST') {
                return acceptance();
            }

            return String(url).includes('/invite/')
                ? Response.json({ valid: true, data: { program_name: 'Rabaska', email: MARIE.email } })
                : Response.json({ user: MARIE });
        }),
    );
}

const acceptances = () =>
    vi.mocked(fetch).mock.calls.flatMap(([, init]) => (init?.method === 'POST' ? [init.body && JSON.parse(String(init.body))] : []));

async function fillAccount(page: Awaited<ReturnType<typeof openInvitation>>): Promise<void> {
    for (const [index, value] of [' Marie ', 'secret-password', 'secret-password'].entries()) {
        await page.findAll<HTMLInputElement>('form input')[index]!.setValue(value);
    }
}

it('creates the account of a guest, and opens the programs', async () => {
    serverAnswers(() => Response.json({ message: 'Welcome!' }));
    const page = await openInvitation();
    await fillAccount(page);

    button(fr.programsInvite.acceptButton).click();

    await vi.waitFor(() => expect(page.router.currentRoute.value.name).toBe('programs.list'));
    expect(acceptances()).toEqual([
        { name: 'Marie', password: 'secret-password', password_confirmation: 'secret-password' },
    ]);
});

it('accepts for the person who is signed in, without an account to create', async () => {
    useAuthStore().markAuthenticated(MARIE);
    serverAnswers(() => Response.json({ message: 'Welcome!' }));
    const page = await openInvitation();

    button(fr.programsInvite.acceptButton).click();

    await vi.waitFor(() => expect(page.router.currentRoute.value.name).toBe('programs.list'));
    expect(acceptances()).toEqual([undefined]);
});

it.each([
    [
        'the server refuses',
        () => Response.json({ message: 'x', errors: { email: ['Un compte existe déjà.'] } }, { status: 422 }),
        'Un compte existe déjà.',
    ],
    ['the page of a Wi-Fi answers', () => new Response('<html>Wi-Fi</html>'), fr.connection.serverUnreachable],
    ['the server breaks down', () => new Response('<html>', { status: 500 }), fr.programsInvite.acceptFailed],
])('stays on the invitation and says why when %s', async (_case, acceptance, reason) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    setLocale('fr');
    serverAnswers(acceptance);
    const page = await openInvitation();
    await fillAccount(page);

    button(fr.programsInvite.acceptButton).click();

    await vi.waitFor(() => expect(page.get('[role="alert"]').text()).toBe(reason));
    expect(page.router.currentRoute.value.path).toContain('/invite/');
    expect(page.findAll<HTMLInputElement>('form input')[0]!.element.value).toBe(' Marie ');
});
