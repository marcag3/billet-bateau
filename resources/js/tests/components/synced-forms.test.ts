import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { QLayout, QPageContainer, Quasar } from 'quasar';
import { afterEach, expect, it, vi } from 'vitest';
import { h, reactive, ref, shallowRef, type Component, type SetupContext } from 'vue';
import { createI18n } from 'vue-i18n';
import AppPolylineTraceField from '../../components/molecules/AppPolylineTraceField.vue';
import AppWaterRouteForm from '../../components/molecules/AppWaterRouteForm.vue';
import AppBoatEditPage from '../../pages/AppBoatEditPage.vue';
import AppProgramEditPage from '../../pages/AppProgramEditPage.vue';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown>, route: { params: {} } }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => mocks.context }));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => mocks.route,
    useRouter: () => ({ push: vi.fn() }),
}));

enableAutoUnmount(afterEach);

const program_id = 'program-1';
const boat = { program_id, capacity: 4, notes: null, boat_type_id: null };
const waterRoute = { program_id, duration_minutes: 45, preparation_minutes: 10, trace: '' };

async function mountForm(form: Component, props: Record<string, unknown> = {}) {
    const collections = {
        programs: localCollection([
            { id: program_id, name: 'Un', description: 'Avant', timezone: 'America/Toronto', booking_questions: '["Repas"]' },
        ]),
        boats: localCollection([
            { id: 'one', name: 'Un', ...boat },
            { id: 'two', name: 'Deux', ...boat },
        ]),
        water_routes: localCollection([
            { id: 'one', name: 'Un', ...waterRoute },
            { id: 'two', name: 'Deux', ...waterRoute },
        ]),
        boat_types: localCollection([]),
        program_user: localCollection([]),
    };
    mocks.route = reactive({ params: { programId: program_id, boatId: 'one' } });
    mocks.context = {
        activeProgramIdRef: ref(program_id),
        hasBootstrappedCollection: ref(true),
        currentUserIdRef: ref('user'),
        powerSyncDbRef: shallowRef(null),
        refreshOutboxSnapshot: vi.fn(),
        collections: Object.fromEntries(Object.entries(collections).map(([name, rows]) => [name, shallowRef(rows)])),
    };
    // A page shows nothing out of a layout.
    const Layout = (_props: object, { attrs }: SetupContext) => h(QLayout, () => h(QPageContainer, () => h(form, attrs)));
    const wrapper = mount(Object.assign(Layout, { inheritAttrs: false }), {
        attachTo: document.body,
        attrs: props,
        global: {
            plugins: [[Quasar, quasarOptions], createI18n({ legacy: false, locale: 'fr', messages: { fr } })],
            stubs: { RouterLink: true, [AppPolylineTraceField.__name ?? '']: true },
        },
    });
    await flushPromises();

    return { wrapper, collections };
}

function input(wrapper: VueWrapper, label: string) {
    return wrapper
        .findAll<HTMLInputElement>('form input, form textarea')
        .find((field) => field.attributes('aria-label')?.startsWith(label))!;
}

it('keeps the name typed for a boat when a sync changes it, but not for the next boat', async () => {
    const { wrapper, collections } = await mountForm(AppBoatEditPage);
    const value = (label: string) => input(wrapper, label).element.value;
    await input(wrapper, fr.boatsList.name).setValue('');
    collections.boats.update('one', (draft) => {
        Object.assign(draft, { name: 'Ailleurs', capacity: 5 });
    });
    await flushPromises();

    expect(value(fr.boatsList.name)).toBe('');
    expect(value(fr.boatsList.capacity)).toBe('5');

    Object.assign(mocks.route.params, { boatId: 'two' });
    await flushPromises();
    expect(value(fr.boatsList.name)).toBe('Deux');
});

it('keeps the name typed for a route when a sync changes it, but not for the next route', async () => {
    const { wrapper, collections } = await mountForm(AppWaterRouteForm, { programId: program_id, waterRouteId: 'one' });
    const value = (label: string) => input(wrapper, label).element.value;
    await input(wrapper, fr.waterRoutesList.name).setValue('Tapé');
    collections.water_routes.update('one', (draft) => {
        Object.assign(draft, { name: 'Ailleurs', duration_minutes: 60 });
    });
    await flushPromises();

    expect(value(fr.waterRoutesList.name)).toBe('Tapé');
    expect(value(fr.waterRoutesList.duration)).toBe('60');

    await wrapper.setProps({ waterRouteId: 'two' });
    await flushPromises();
    expect(value(fr.waterRoutesList.name)).toBe('Deux');
});

it('keeps what is typed for a program, and shows what changed elsewhere', async () => {
    const { wrapper, collections } = await mountForm(AppProgramEditPage);
    const values = () => wrapper.findAll<HTMLInputElement>('form input, form textarea').map(({ element }) => element.value);
    const typed = wrapper.findAll<HTMLInputElement>('form input').find(({ element }) => element.value === 'Un')!;
    await typed.setValue('Tapé');
    collections.programs.update(program_id, (draft) => {
        Object.assign(draft, { name: 'Ailleurs', description: 'Après', booking_questions: '["Allergies"]' });
    });
    await flushPromises();

    expect(values()).toEqual(expect.arrayContaining(['Tapé', 'Après', 'Allergies']));
    expect(values()).not.toContain('Ailleurs');
});
