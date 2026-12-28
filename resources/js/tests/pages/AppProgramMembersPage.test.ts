import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import AppProgramMembersPage from '../../pages/AppProgramMembersPage.vue';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { programId: 'program-1' } }),
    useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext(mocks.context),
}));

const NEEDS_CONNECTION = 'This page needs a connection';
const NO_MEMBER = 'No members found.';
const OWNER_ONLY = 'Only the program owner can manage program members.';

type Answer = () => Promise<Response>;

const noNetwork: Answer = async () => {
    throw new TypeError('Failed to fetch');
};
const crash: Answer = async () => Response.json({ message: 'Server Error' }, { status: 500 });
const membersAnswer =
    (...names: string[]): Answer =>
    async () =>
        Response.json({
            data: {
                members: names.map((name) => ({ user_id: name, name, email: `${name}@example.com`, role: 'admin' })),
                pending_invitations: [],
            },
        });

let answer: Answer;

async function openPage(first: Answer) {
    answer = first;
    const wrapper = mountPage(AppProgramMembersPage, { locale: 'en' });
    await flushPromises();

    return wrapper;
}

async function networkReturns(next: Answer): Promise<void> {
    answer = next;
    window.dispatchEvent(new Event('online'));
    await flushPromises();
}

enableAutoUnmount(afterEach);

beforeEach(() => {
    mocks.context = {
        hasBootstrappedCollection: ref(true),
        currentUserIdRef: ref('owner'),
        collections: {
            program_user: shallowRef(
                localCollection([{ id: 'pu-1', program_id: 'program-1', user_id: 'owner', role: 'owner' }]),
            ),
        },
    };
    vi.stubGlobal('fetch', vi.fn(() => answer()));
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('AppProgramMembersPage', () => {
    it.each([
        { role: 'owner', isRefused: false },
        { role: 'admin', isRefused: true },
    ])('waits for the role before it refuses anyone: $role', async ({ role, isRefused }) => {
        const { collection, finish } = loadingCollection([
            { id: 'pu-1', program_id: 'program-1', user_id: 'owner', role },
        ]);
        (mocks.context.collections as Record<string, unknown>).program_user = shallowRef(collection);
        const page = await openPage(membersAnswer('Marie'));
        expect(page.text()).not.toContain(OWNER_ONLY);
        expect(page.find('.q-spinner').exists()).toBe(true);

        finish();
        await flushPromises();
        expect(page.text().includes(OWNER_ONLY)).toBe(isRefused);
        expect(page.text().includes('Marie')).toBe(!isRefused);
        expect(page.find('.q-spinner').exists()).toBe(false);
    });

    it('does not wait forever for a role that could not load: the layout says so', async () => {
        mocks.context.failedLists = shallowRef(new Set(['program_user']));
        const { collection } = loadingCollection([{ id: 'pu-1' }]);
        (mocks.context.collections as Record<string, unknown>).program_user = shallowRef(collection);
        const page = await openPage(membersAnswer('Marie'));

        expect(page.find('.q-spinner').exists()).toBe(false);
        expect(page.text()).not.toContain(OWNER_ONLY);
    });

    it('says that it needs a connection instead of an empty list, and loads when the network returns', async () => {
        const page = await openPage(noNetwork);

        expect(page.get('[role="alert"]').text()).toContain(NEEDS_CONNECTION);
        expect(page.text()).not.toContain('fetch');
        expect(page.text()).not.toContain(NO_MEMBER);
        expect(page.find('input').exists()).toBe(false);

        await networkReturns(membersAnswer('Marie'));
        expect(page.text()).toContain('Marie');
        expect(page.text()).not.toContain(NEEDS_CONNECTION);
    });

    it('moves the focus from « Try again » to the title once the page is there', async () => {
        const page = await openPage(noNetwork);
        const retry = page.get<HTMLElement>('.q-banner button');
        retry.element.focus();

        answer = membersAnswer('Marie');
        await retry.trigger('click');
        await flushPromises();

        expect(document.activeElement?.tagName).toBe('H1');
    });

    it('does not blame the network when the server fails', async () => {
        const page = await openPage(crash);

        expect(page.get('[role="alert"]').text()).toBe('Could not load program members.');
        expect(page.text()).not.toContain(NO_MEMBER);
    });

    it('says that the list is empty once the server said so', async () => {
        const page = await openPage(membersAnswer());

        expect(page.text()).toContain(NO_MEMBER);
    });

    it('keeps the list and the email being typed when the network drops, and says why an invitation fails', async () => {
        const page = await openPage(membersAnswer('Marie'));
        const email = page.get('input');
        await email.setValue('luc@example.com');

        answer = noNetwork;
        await page.get('form').trigger('submit');
        await vi.waitFor(() =>
            expect(page.text()).toContain('The server is out of reach. Try again once the network is back.'),
        );

        document.dispatchEvent(new Event('visibilitychange'));
        await flushPromises();
        expect(page.text()).toContain('This list may be out of date');
        expect(page.text()).toContain('Marie');

        await networkReturns(membersAnswer('Marie', 'Paul'));
        expect(page.text()).toContain('Paul');
        expect(page.text()).not.toContain('This list may be out of date');
        expect(email.element.isConnected).toBe(true);
        expect(email.element.value).toBe('luc@example.com');
    });

    it('says the limit of an email that is too long, and sends no invitation', async () => {
        const page = await openPage(membersAnswer('Marie'));
        vi.mocked(fetch).mockClear();
        const email = page.get<HTMLInputElement>('input');
        const tooLong = 'a@example.com'.padStart(256, 'a');
        await email.setValue(tooLong);

        await page.get('form').trigger('submit');

        await vi.waitFor(() =>
            expect(email.element.closest('.q-field')?.querySelector('[role="alert"]')?.textContent).toBe(
                'Too long: at most 255 characters.',
            ),
        );
        expect(email.element.value).toBe(tooLong);
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each([
        ['', 'This field is required.'],
        ['abc', 'Enter a valid email address.'],
    ])('says next to the field why the invitation to « %s » is not sent', async (email, reason) => {
        const page = await openPage(membersAnswer('Marie'));
        const field = page.get<HTMLInputElement>('input[type="email"]');
        await field.setValue(email);
        vi.mocked(fetch).mockClear();

        page.get<HTMLButtonElement>('button[type="submit"]').element.click();

        await vi.waitFor(() => expect(page.get('.q-field [role="alert"]').text()).toBe(reason));
        await flushPromises();
        expect(document.activeElement).toBe(field.element);
        expect(fetch).not.toHaveBeenCalled();
    });

    it('empties the field once the invitation is sent, and says so until the next one', async () => {
        const page = await openPage(membersAnswer('Marie'));
        const field = page.get<HTMLInputElement>('input[type="email"]');
        await field.setValue(' paul@example.com ');

        page.get<HTMLButtonElement>('button[type="submit"]').element.click();

        await vi.waitFor(() => expect(page.text()).toContain('Invitation sent'));
        const sent = vi.mocked(fetch).mock.calls.map(([, init]) => init?.body).find((body) => body !== undefined);
        expect(JSON.parse(String(sent))).toMatchObject({ email: 'paul@example.com' });
        expect(field.element.value).toBe('');
        expect(page.find('.q-field [role="alert"]').exists()).toBe(false);

        await field.setValue('abc');
        page.get<HTMLButtonElement>('button[type="submit"]').element.click();
        await vi.waitFor(() => expect(page.get('.q-field [role="alert"]').text()).toBe('Enter a valid email address.'));
        expect(page.text()).not.toContain('Invitation sent');
    });
});
