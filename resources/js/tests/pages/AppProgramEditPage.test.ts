import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { QLayout, QPageContainer, Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h, reactive, ref, shallowRef } from 'vue';
import AppProgramEditPage from '../../pages/AppProgramEditPage.vue';
import { quasarOptions } from '../../quasar.options';
import { i18n } from '../../utilities/i18n';
import { localCollection } from '../mocks/local-collection';

type Membership = { id: string; program_id: string; user_id: string; role: string };
type QueueListener = { onResult: (result: { array: unknown[] }) => void };

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown>, route: {} as { params: { programId: string } } }));

vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => mocks.route,
    useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => mocks.context,
}));

const membership = (programId: string, role: string): Membership => ({
    id: `${programId}.me`,
    program_id: programId,
    user_id: 'me',
    role,
});

let memberships: ReturnType<typeof localCollection<Membership>>;
/** Ids of the programs whose creation waits in the upload queue. */
let waitingCreations: string[];
let queueListeners: (() => void)[];

function setMemberships(rows: Membership[]): void {
    memberships = localCollection(rows);
    (mocks.context.collections as Record<string, unknown>).program_user = shallowRef(memberships);
}

function setWaitingCreations(ids: string[]): void {
    waitingCreations = ids;
    queueListeners.forEach((notify) => notify());
}

async function openPage() {
    const wrapper = mount(
        { render: () => h(QLayout, () => h(QPageContainer, () => h(AppProgramEditPage))) },
        {
            global: {
                plugins: [[Quasar, quasarOptions], i18n],
                stubs: {
                    AppProgramForm: { template: '<form><slot name="actions" :isSubmitting="false" :fieldsDisabled="false" /></form>' },
                },
            },
        },
    );
    await flushPromises();

    return {
        save: () => wrapper.findAll('button').some((button) => button.text().includes('Save')),
        remove: () => wrapper.findAll('button').some((button) => button.text().includes('Delete')),
    };
}

enableAutoUnmount(afterEach);

beforeEach(() => {
    waitingCreations = [];
    queueListeners = [];
    mocks.route = reactive({ params: { programId: 'program-1' } });
    mocks.context = {
        hasBootstrappedCollection: ref(true),
        currentUserIdRef: ref('me'),
        powerSyncDbRef: shallowRef({
            watch: (_sql: string, [programId]: string[], { onResult }: QueueListener) => {
                const notify = () =>
                    onResult({ array: waitingCreations.filter((id) => id === programId).map((id) => ({ id })) });
                queueListeners.push(notify);
                notify();
            },
        }),
        collections: {
            programs: shallowRef(localCollection([{ id: 'program-1' }, { id: 'program-2' }])),
        },
    };
    setMemberships([]);
});

describe('AppProgramEditPage', () => {
    it('lets the owner delete the program', async () => {
        setMemberships([membership('program-1', 'owner')]);

        expect((await openPage()).remove()).toBe(true);
    });

    it('hides the deletion from an administrator, who can still save', async () => {
        setMemberships([membership('program-1', 'admin'), membership('program-2', 'owner')]);
        const page = await openPage();

        expect(page.save()).toBe(true);
        expect(page.remove()).toBe(false);
    });

    it('hides the deletion until the role is known, and follows its changes', async () => {
        const page = await openPage();
        expect(page.remove()).toBe(false);

        memberships.insert(membership('program-1', 'owner'));
        await flushPromises();
        expect(page.remove()).toBe(true);

        memberships.update('program-1.me', (draft) => {
            draft.role = 'admin';
        });
        await flushPromises();
        expect(page.remove()).toBe(false);
    });

    it('follows the role in the program of the page', async () => {
        setMemberships([membership('program-1', 'owner'), membership('program-2', 'admin')]);
        const page = await openPage();

        mocks.route.params.programId = 'program-2';
        await flushPromises();

        expect(page.remove()).toBe(false);
    });

    it('lets its creator delete a program that waits to be sent, whose role is not known yet', async () => {
        waitingCreations = ['program-1'];
        const page = await openPage();
        expect(page.remove()).toBe(true);

        setWaitingCreations([]);
        await flushPromises();
        expect(page.remove()).toBe(false);
    });

    it('does not take the waiting creation of another program for this one', async () => {
        waitingCreations = ['program-1'];
        const page = await openPage();

        mocks.route.params.programId = 'program-2';
        await flushPromises();

        expect(page.remove()).toBe(false);
    });
});
