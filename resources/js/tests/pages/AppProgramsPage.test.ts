import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { QLayout, QPageContainer, Quasar } from 'quasar';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { h, ref, shallowRef } from 'vue';
import { createI18n } from 'vue-i18n';
import AppProgramsPage from '../../pages/AppProgramsPage.vue';
import { resetSyncHealthSnapshot, syncHealthSnapshot } from '../../powersync/sync-health-state';
import { useAuthStore } from '../../store/auth.store';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => mocks.context }));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ matched: [] }),
}));

const isListReceived = ref(false);

enableAutoUnmount(afterEach);
beforeEach(() => {
    isListReceived.value = false;
    resetSyncHealthSnapshot();
});

function openPage(programs: { id: string; name: string }[] = []) {
    mocks.context = {
        hasBootstrappedCollection: ref(true),
        persistenceUnavailable: ref(false),
        initialUserScopeSyncComplete: isListReceived,
        collections: { programs: shallowRef(localCollection(programs)) },
    };

    const pinia = createPinia();
    setActivePinia(pinia);

    return mount(() => h(QLayout, () => h(QPageContainer, () => h(AppProgramsPage))), {
        attachTo: document.body,
        global: {
            plugins: [pinia, [Quasar, quasarOptions], createI18n({ legacy: false, locale: 'fr', messages: { fr } })],
            stubs: { RouterLink: true },
        },
    });
}

async function change(health: Partial<typeof syncHealthSnapshot.value>) {
    syncHealthSnapshot.value = { ...syncHealthSnapshot.value, ...health };
    await flushPromises();
}

it('says that a list never received needs a connection, then shows it once it is here', async () => {
    const page = openPage([{ id: 'program-1', name: 'Essai local' }]);
    const status = page.get('[role="status"]');
    expect(status.text()).toContain('Synchronisation de vos programmes…');
    expect(page.find('.q-skeleton').exists()).toBe(true);

    await change({ browserOnline: false });
    expect(status.text()).toContain('Il faut une connexion Internet');
    expect(status.text()).not.toContain('Synchronisation de vos programmes…');
    expect(page.find('.q-skeleton').exists()).toBe(false);

    isListReceived.value = true;
    await flushPromises();
    expect(page.find('[role="status"]').exists()).toBe(false);
    expect(page.text()).toContain('Modifier');
});

it('points to the sync status when the server answers but the list does not come', async () => {
    const page = openPage();

    await change({ hasBootstrapped: true, downloadError: 'HTTP 503', troubleSinceMs: Date.now() - 60_000 });

    expect(page.get('[role="status"]').text()).toContain("L'état de la synchronisation");
});

it('asks to sign in again once the session has expired: the sync status is then hidden', async () => {
    const page = openPage();

    useAuthStore().markAuthExpired();
    await change({ hasBootstrapped: true, downloadError: 'Unauthenticated.', troubleSinceMs: Date.now() - 60_000 });

    expect(page.get('[role="status"]').text()).toContain('Reconnectez-vous');
    expect(page.text()).not.toContain("L'état de la synchronisation");
});

it('says that there is no program, even offline, once the list was received empty', async () => {
    isListReceived.value = true;
    const page = openPage();

    await change({ browserOnline: false });

    expect(page.text()).toContain("Aucun programme pour l'instant");
    expect(page.text()).not.toContain('Il faut une connexion Internet');
});
