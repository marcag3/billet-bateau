import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref, shallowRef } from 'vue';
import AppForm from '../../components/ui/AppForm.vue';
import AppProgramEditPage from '../../pages/AppProgramEditPage.vue';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

type Membership = { id: string; program_id: string; user_id: string; role: string };

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown>, route: {} as { params: { programId: string } }, push: vi.fn() }));

vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => mocks.route,
    useRouter: () => ({ push: mocks.push }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext(mocks.context),
}));

const membership = (programId: string, role: string): Membership => ({
    id: `${programId}.me`,
    program_id: programId,
    user_id: 'me',
    role,
});

let memberships: ReturnType<typeof localCollection<Membership>>;

function setMemberships(rows: Membership[]): void {
    memberships = localCollection(rows);
    (mocks.context.collections as Record<string, unknown>).program_user = shallowRef(memberships);
}

async function openPage() {
    const wrapper = mountPage(AppProgramEditPage, {
        locale: 'en',
        stubs: {
            AppProgramForm: {
                components: { AppForm },
                template: '<AppForm @submit="() => {}"><slot name="actions" :isSubmitting="false" :fieldsDisabled="false" /></AppForm>',
            },
        },
    });
    await flushPromises();

    return {
        isNotFound: () => wrapper.text().includes('This program could not be loaded'),
        save: () => wrapper.findAll('button').some((button) => button.text().includes('Save')),
        remove: () => wrapper.findAll('button').some((button) => button.text().includes('Delete')),
    };
}

enableAutoUnmount(afterEach);

beforeEach(() => {
    mocks.route = reactive({ params: { programId: 'program-1' } });
    mocks.push.mockReset();
    mocks.context = {
        hasBootstrappedCollection: ref(true),
        currentUserIdRef: ref('me'),
        collections: {
            programs: shallowRef(localCollection([{ id: 'program-1' }, { id: 'program-2' }])),
        },
    };
    setMemberships([]);
});

describe('AppProgramEditPage', () => {
    it.each([
        { state: 'is there', rows: [{ id: 'program-1' }], isFound: true },
        { state: 'is gone', rows: [{ id: 'program-2' }], isFound: false },
    ])('says nothing about the program while it loads, then that it $state', async ({ rows, isFound }) => {
        const { collection, finish } = loadingCollection(rows);
        (mocks.context.collections as Record<string, unknown>).programs = shallowRef(collection);
        const page = await openPage();
        expect(page.isNotFound()).toBe(false);
        expect(page.save()).toBe(false);

        finish();
        await flushPromises();
        expect(page.isNotFound()).toBe(!isFound);
        expect(page.save()).toBe(isFound);
    });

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

    it.each([
        {
            case: 'the departure with guests on board',
            rows: {
                trips: [{ id: 'trip-1', scheduled_departure_at: '2026-06-02T02:30:00Z' }],
                voyages: [{ id: 'voyage-1', program_id: 'program-1', trip_id: 'trip-1', status: 'underway' }],
                passengers: [{ id: 'passenger-1', voyage_id: 'voyage-1' }],
                bookings: [],
            },
            button: 'Open voyages',
            route: { name: 'control.voyages.list', query: { date: '2026-06-01' } },
        },
        {
            case: 'the first trip to cancel',
            rows: {
                trips: [{ id: 'trip-1', scheduled_departure_at: '2999-06-02T02:30:00Z' }],
                voyages: [],
                passengers: [],
                bookings: [{ id: 'booking-1', program_id: 'program-1', trip_id: 'trip-1', deleted_at: null }],
            },
            button: 'Open trips',
            route: { name: 'programs.control', query: { date: '2999-06-01' } },
        },
    ])('shows the owner $case, on its day', async ({ rows, button, route }) => {
        setMemberships([membership('program-1', 'owner')]);
        Object.assign(
            mocks.context.collections as Record<string, unknown>,
            Object.fromEntries(Object.entries(rows).map(([name, list]) => [name, shallowRef(localCollection<{ id: string }>(list))])),
        );
        await openPage();
        const click = async (label: string) => {
            [...document.querySelectorAll<HTMLElement>('.q-btn')].find((item) => item.textContent.includes(label))!.click();
            await flushPromises();
        };

        await click('Delete');
        await click(button);

        expect(mocks.push).toHaveBeenCalledExactlyOnceWith({ ...route, params: { programId: 'program-1' } });
    });
});
