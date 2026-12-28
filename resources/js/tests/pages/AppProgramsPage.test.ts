import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reactive, ref, shallowRef } from 'vue';
import AppProgramsPage from '../../pages/AppProgramsPage.vue';
import { readSyncError } from '../../powersync/sync-error';
import { recordSyncFacts, resetSyncFacts } from '../../powersync/sync-health-state';
import { useAuthStore } from '../../store/auth.store';
import { resetAppMediaConfig, setAppMediaConfig } from '../../utilities/media-config';
import { PROGRAM_BANNER_FALLBACK_URL } from '../../utilities/program-banner-url';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => route,
    useRouter: () => ({
        replace: ({ query }: { query: Record<string, string> }) => {
            route.query = query;
        },
    }),
}));

const route = reactive({ matched: [], query: {} as Record<string, string> });
const isListReceived = ref(false);

enableAutoUnmount(afterEach);
beforeEach(() => {
    route.query = {};
    isListReceived.value = false;
    resetSyncFacts();
    resetAppMediaConfig();
});

function openPage(programs: { id: string; name: string; description?: string; banner_object_key?: string; end_date?: string }[] = []) {
    const collection = localCollection(programs);
    mocks.context = {
        hasBootstrappedCollection: ref(true),
        persistenceUnavailable: ref(false),
        isStartScriptMissing: ref(false),
        initialUserScopeSyncComplete: isListReceived,
        collections: { programs: shallowRef(collection) },
    };

    return Object.assign(mountPage(AppProgramsPage), { programs: collection });
}

async function change(facts: Parameters<typeof recordSyncFacts>[0]) {
    recordSyncFacts(facts);
    await flushPromises();
}

it('says that a list never received needs a connection, then shows it once it is here', async () => {
    const page = openPage();
    const status = page.get('[role="status"]');
    expect(status.text()).toContain('Synchronisation de vos programmes…');
    expect(page.find('.q-skeleton').exists()).toBe(true);

    await change({ isBrowserOnline: false });
    expect(status.text()).toContain('Il faut une connexion Internet');
    expect(status.text()).not.toContain('Synchronisation de vos programmes…');
    expect(page.find('.q-skeleton').exists()).toBe(false);
    expect(page.text()).not.toContain('Aucun programme');

    page.programs.insert({ id: 'program-1', name: 'Essai local' });
    isListReceived.value = true;
    await flushPromises();
    expect(page.find('[role="status"]').exists()).toBe(false);
    expect(page.text()).toContain('Modifier');
});

it('shows a program created before the list was received, under the notice', async () => {
    const page = openPage([
        { id: 'program-1', name: 'Créé ici' },
        { id: 'program-2', name: 'Fini', end_date: '2020-01-01' },
    ]);
    await flushPromises();
    expect(page.get('[role="status"]').text()).toContain('Synchronisation de vos programmes…');
    expect(page.find('.q-skeleton').exists()).toBe(false);
    expect(page.text()).toContain('Créé ici');

    await change({ isBrowserOnline: false });
    expect(page.get('[role="status"]').text()).toContain('La liste complète de vos programmes');
    expect(page.text()).toContain('Créé ici');
    expect(page.text()).not.toContain('Fini');

    await page.findAll('.q-tab')[1].trigger('click');
    expect(page.text()).toContain('Fini');
    expect(page.text()).not.toContain('Créé ici');
});

it('points to the sync status when the server answers but the list does not come', async () => {
    const page = openPage();

    await change({ downloadError: readSyncError('HTTP 503'), downloadFaultSinceMs: Date.now() - 60_000 });

    expect(page.get('[role="status"]').text()).toContain("L'état de la synchronisation");
});

it('asks to sign in again once the session has expired: the sync status is then hidden', async () => {
    const page = openPage();

    useAuthStore().markAuthExpired();
    await change({ downloadError: readSyncError('Refused.'), downloadFaultSinceMs: Date.now() - 60_000 });

    expect(page.get('[role="status"]').text()).toContain('Reconnectez-vous');
    expect(page.text()).not.toContain("L'état de la synchronisation");
});

it('says that there is no program, even offline, once the list was received empty', async () => {
    isListReceived.value = true;
    const page = openPage();

    await change({ isBrowserOnline: false });

    expect(page.text()).toContain("Aucun programme pour l'instant");
    expect(page.text()).not.toContain('Il faut une connexion Internet');
});

it('neither loads forever nor says that there is no program when the list could not load: the layout says so', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    isListReceived.value = true;
    const { collection, fail } = loadingCollection([{ id: 'program-1', name: 'Essai local' }]);
    const failedLists = shallowRef<ReadonlySet<string>>(new Set());
    mocks.context = { initialUserScopeSyncComplete: isListReceived, failedLists, collections: { programs: shallowRef(collection) } };
    const page = mountPage(AppProgramsPage);
    expect(page.find('.q-skeleton').exists()).toBe(true);

    fail();
    failedLists.value = new Set(['programs']);
    await flushPromises();

    expect(page.text()).not.toContain('Aucun programme');
    expect(page.text()).not.toContain('Synchronisation de vos programmes…');
    expect(page.find('.q-skeleton').exists()).toBe(false);
});

it('names each program while its banner loads, and when no picture can be loaded', async () => {
    setAppMediaConfig({ publicBaseUrl: 'https://media.example', trustedImageOrigins: [] });
    isListReceived.value = true;
    const page = openPage([
        { id: 'program-1', name: 'Essai local', description: 'Au départ du quai', banner_object_key: 'uploads/x.jpg' },
        { id: 'program-2', name: 'Essai Paris' },
    ]);
    const expectNames = () => {
        for (const text of ['Essai local', 'Au départ du quai', 'Essai Paris']) {
            expect(page.text()).toContain(text);
        }
    };
    const failImages = async () => {
        await Promise.all(page.findAll('img').map((image) => image.trigger('error')));
        await flushPromises();
    };
    await flushPromises();
    expectNames();

    await failImages();
    expect(page.findAll('img').map((image) => image.attributes('src'))).toEqual([PROGRAM_BANNER_FALLBACK_URL]);
    expectNames();

    await failImages();
    expect(page.find('img').exists()).toBe(false);
    expectNames();
});
