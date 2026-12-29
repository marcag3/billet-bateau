import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppProfilePage from '../../pages/AppProfilePage.vue';
import { AUTH_MARKER_STORAGE_KEY } from '../../store/auth-marker';
import { useAuthStore } from '../../store/auth.store';
import { button } from '../mocks/dialogs';
import { mountPage } from '../mocks/mount-page';

vi.mock('../../powersync/bootstrap', () => ({
    bootstrapAppPowerSync: vi.fn(async () => undefined),
    teardownAppPowerSync: vi.fn(async () => undefined),
}));

const MARIE = { id: 'user-1', name: 'Marie', email: 'marie@example.com', pending_email: null };

let isNetworkUp: boolean;
let server: { name: string; pending_email?: string };

/** Resolves once the save is sent, with what lets its answer through. */
function holdSave(): Promise<() => void> {
    const respond = vi.mocked(fetch).getMockImplementation()!;

    return new Promise((sent) => {
        vi.mocked(fetch).mockImplementation(async (url, init) => {
            if (init?.method === 'PUT') {
                await new Promise<void>((answer) => sent(answer));
            }

            return respond(url, init);
        });
    });
}

function openPage() {
    return mountPage(AppProfilePage, { locale: 'en' });
}

enableAutoUnmount(afterEach);

beforeEach(() => {
    isNetworkUp = true;
    server = { name: 'Marie' };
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
    vi.useRealTimers();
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

    it('shows the next person their own account when the answer to a save of the one before comes late', async () => {
        const auth = useAuthStore();
        auth.markAuthenticated(MARIE);
        const page = openPage();
        await page.get('input[autocomplete="name"]').setValue('Marie T.');
        const sent = holdSave();
        button('Save profile').click();
        const answer = await sent;

        auth.markAuthenticated({ id: 'user-2', name: 'Luc', email: 'luc@example.com', pending_email: null });
        answer();
        await flushPromises();

        expect(auth.user?.name).toBe('Luc');
        expect(window.localStorage.getItem(AUTH_MARKER_STORAGE_KEY)).toBe('user-2');
        expect(field('name').value).toBe('Luc');
    });

    const field = (autocomplete: string, form = 0) =>
        document.querySelectorAll('form')[form]!.querySelector<HTMLInputElement>(`input[autocomplete="${autocomplete}"]`)!;
    const errorOf = (input: HTMLInputElement) => input.closest('.q-field')?.querySelector('[role="alert"]')?.textContent;

    it('goes to the missing name when the profile is saved', async () => {
        useAuthStore().markAuthenticated(MARIE);
        const page = openPage();
        await page.get('input[autocomplete="name"]').setValue('');
        button('Save profile').click();

        await vi.waitFor(() => expect(document.activeElement).toBe(field('name')));
        expect(errorOf(field('name'))).toBe('This field is required.');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('says what is wrong again when the language changes, and keeps what is typed', async () => {
        useAuthStore().markAuthenticated(MARIE);
        const page = openPage();
        await page.get('input[autocomplete="name"]').setValue('');
        await page.get('input[type="email"]').setValue('new@example.com');
        button('Save profile').click();
        await vi.waitFor(() => expect(errorOf(field('name'))).toBe('This field is required.'));

        page.vm.$i18n.locale = 'fr';

        await vi.waitFor(() => expect(errorOf(field('name'))).toBe('Ce champ est obligatoire.'));
        expect(errorOf(field('current-password'))).toBe('Ce champ est obligatoire.');
        expect(field('email').value).toBe('new@example.com');
        expect(errorOf(field('new-password', 1))).toBeUndefined();
    });

    it('asks for the current password next to its field before the address changes, with the other errors', async () => {
        useAuthStore().markAuthenticated(MARIE);
        const page = openPage();
        await page.get('input[type="email"]').setValue('new@example.com');
        expect(errorOf(field('current-password'))).toBeUndefined();
        button('Save profile').click();

        await vi.waitFor(() => expect(document.activeElement).toBe(field('current-password')));
        expect(errorOf(field('current-password'))).toBe('This field is required.');

        await page.get('input[autocomplete="name"]').setValue('');
        await page.get('input[type="email"]').setValue('');
        button('Save profile').click();

        await vi.waitFor(() => expect(document.activeElement).toBe(field('name')));
        expect(['name', 'email', 'current-password'].map((name) => errorOf(field(name)))).toEqual([
            'This field is required.',
            'This field is required.',
            'This field is required.',
        ]);
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each(['marie@example.com', ' Marie@Example.com '])(
        'saves the name without a password once the address is back to the saved one: «%s»',
        async (address) => {
            useAuthStore().markAuthenticated(MARIE);
            const page = openPage();
            await page.get('input[type="email"]').setValue('new@example.com');
            button('Save profile').click();
            await vi.waitFor(() => expect(errorOf(field('current-password'))).toBe('This field is required.'));

            await page.get('input[type="email"]').setValue(address);
            await page.get('input[autocomplete="name"]').setValue('Marie T.');
            expect(field('current-password')).toBeNull();
            button('Save profile').click();

            await vi.waitFor(() => expect(server.name).toBe('Marie T.'));
        },
    );

    it('shows the password field without an error when it appears after another refusal', async () => {
        useAuthStore().markAuthenticated(MARIE);
        const page = openPage();
        await page.get('input[autocomplete="name"]').setValue('');
        button('Save profile').click();
        await vi.waitFor(() => expect(errorOf(field('name'))).toBe('This field is required.'));

        vi.useFakeTimers();
        await page.get('input[type="email"]').setValue('new@example.com');
        // The validation comes 5 ms after the change.
        await vi.advanceTimersByTimeAsync(100);

        expect(errorOf(field('current-password'))).toBeUndefined();
    });

    it('shows each missing password and goes to the first', async () => {
        useAuthStore().markAuthenticated(MARIE);
        openPage();
        button('Change password').click();

        await vi.waitFor(() => expect(document.activeElement).toBe(field('current-password', 1)));
        expect([...document.querySelectorAll('form')[1]!.querySelectorAll('input')].map(errorOf)).toEqual(
            Array(3).fill('This field is required.'),
        );
        expect(fetch).not.toHaveBeenCalled();
    });
});
