import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import AppProgramCreatePage from '../../pages/AppProgramCreatePage.vue';
import AppProgramsPage from '../../pages/AppProgramsPage.vue';
import { localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

enableAutoUnmount(afterEach);

/** Fills the form in, sends it, and gives the list on which the person arrives. */
async function createProgram(values: { endDate: string; isActive: boolean }) {
    mocks.context = {
        hasBootstrappedCollection: ref(true),
        persistenceUnavailable: ref(false),
        isStartScriptMissing: ref(false),
        initialUserScopeSyncComplete: ref(true),
        collections: { programs: shallowRef(localCollection([{ id: 'older', name: 'En cours' }])) },
    };
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/programs', name: 'programs.list', component: AppProgramsPage },
            { path: '/programs/new', name: 'programs.create', component: AppProgramCreatePage },
            { path: '/programs/:programId/edit', name: 'programs.edit', component: { template: '<p />' } },
            { path: '/programs/:programId/control', name: 'programs.control', component: { template: '<p />' } },
        ],
    });
    await router.push('/programs/new');
    const page = mountPage(RouterView, {
        router,
        stubs: { AppProgramForm: { name: 'AppProgramForm', props: ['submitFn'], emits: ['submitted'], template: '<form />' } },
    });
    const form = page.getComponent({ name: 'AppProgramForm' });
    const id = await form.props('submitFn')({
        values: {
            name: 'Tout neuf',
            description: '',
            themeColor: '#000000',
            startDate: '2020-01-01',
            timezone: 'America/Toronto',
            emailSignature: '',
            address: {},
            ...values,
        },
        bookingQuestions: [],
    });
    form.vm.$emit('submitted', id);
    await flushPromises();

    return page;
}

it.each([
    { program: 'that runs', endDate: '2099-01-01', isActive: true, tab: 'Actifs' },
    { program: 'that is not public', endDate: '2099-01-01', isActive: false, tab: 'Actifs' },
    { program: 'that is already over', endDate: '2020-02-01', isActive: true, tab: 'Archivés' },
])('arrives on the list where a new program $program is seen', async ({ endDate, isActive, tab }) => {
    const page = await createProgram({ endDate, isActive });

    expect(page.get('.q-tab--active').text()).toBe(tab);
    expect(page.text()).toContain('Tout neuf');

    // The other programs are one click away.
    await page.findAll('.q-tab')[0].trigger('click');
    await flushPromises();
    expect(page.text()).toContain('En cours');
});
