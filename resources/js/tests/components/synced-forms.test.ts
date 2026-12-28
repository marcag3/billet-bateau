import { enableAutoUnmount, flushPromises, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref, shallowRef, type Component } from 'vue';
import AppPolylineTraceField from '../../components/molecules/AppPolylineTraceField.vue';
import AppProductForm from '../../components/molecules/AppProductForm.vue';
import AppWaterRouteForm from '../../components/molecules/AppWaterRouteForm.vue';
import AppBoatEditPage from '../../pages/AppBoatEditPage.vue';
import AppProgramEditPage from '../../pages/AppProgramEditPage.vue';
import en from '../../utilities/locales/en';
import fr from '../../utilities/locales/fr';
import { localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown>, route: { params: {} } }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));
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
        products: localCollection([]),
        program_user: localCollection([]),
        voyages: localCollection([]),
    };
    mocks.route = reactive({ params: { programId: program_id, boatId: 'one' } });
    mocks.context = {
        activeProgramIdRef: ref(program_id),
        hasBootstrappedCollection: ref(true),
        currentUserIdRef: ref('user'),
        collections: Object.fromEntries(Object.entries(collections).map(([name, rows]) => [name, shallowRef(rows)])),
    };
    const wrapper = mountPage(form, { props, stubs: { [AppPolylineTraceField.__name ?? '']: true } });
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

describe('a record whose numbers are older than the limit', () => {
    const rename = async (wrapper: VueWrapper, label: string) => {
        await input(wrapper, label).setValue('Après');
        await wrapper.get('form').trigger('submit');
    };

    it('lets a boat save its name', async () => {
        const { wrapper, collections } = await mountForm(AppBoatEditPage);
        collections.boats.update('one', (draft) => Object.assign(draft, { capacity: 20_000 }));
        await flushPromises();
        await rename(wrapper, fr.boatsList.name);

        await vi.waitFor(() => expect(collections.boats.get('one')).toMatchObject({ name: 'Après', capacity: 20_000 }));
    });

    it('lets a route save its name', async () => {
        const { wrapper, collections } = await mountForm(AppWaterRouteForm, { programId: program_id, waterRouteId: 'one' });
        const times = { duration_minutes: 30_000, preparation_minutes: 20_000 };
        collections.water_routes.update('one', (draft) => Object.assign(draft, times));
        await flushPromises();
        await rename(wrapper, fr.waterRoutesList.name);

        await vi.waitFor(() => expect(collections.water_routes.get('one')).toMatchObject({ name: 'Après', ...times }));
    });

    it('lets a product save its name', async () => {
        const submitFn = vi.fn().mockResolvedValue('product-1');
        const { wrapper } = await mountForm(AppProductForm, {
            programId: program_id,
            persistedProductId: 'product-1',
            seed: { name: 'Un', capacity: 20_000 },
            submitFn,
        });
        await rename(wrapper, fr.productsList.name);

        await vi.waitFor(() =>
            expect(submitFn).toHaveBeenCalledWith(expect.objectContaining({ name: 'Après', capacity: 20_000 })),
        );
    });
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

it('says its errors in the new language, only where one was shown, and keeps what is typed', async () => {
    const { wrapper } = await mountForm(AppWaterRouteForm, { programId: program_id, waterRouteId: 'one' });
    const hasChanges = () => (wrapper.findComponent(AppWaterRouteForm).vm as unknown as { hasChanges: boolean }).hasChanges;
    const errors = () => wrapper.findAll('.q-field [role="alert"]').map((error) => error.text());
    wrapper.vm.$i18n.locale = 'en';
    await flushPromises();
    expect(hasChanges()).toBe(false);

    const name = input(wrapper, en.waterRoutesList.name);
    name.element.focus();
    await name.setValue('');
    name.element.blur();
    // Wrong too, but the focus has never left it.
    await input(wrapper, en.waterRoutesList.duration).setValue('');
    await vi.waitFor(() => expect(errors()).toEqual([en.boatsList.nameRequired]));

    wrapper.vm.$i18n.locale = 'fr';

    await vi.waitFor(() => expect(errors()).toEqual([fr.boatsList.nameRequired]));
    expect(input(wrapper, fr.waterRoutesList.name).element.value).toBe('');
    expect(input(wrapper, fr.waterRoutesList.duration).element.value).toBe('');
    expect(hasChanges()).toBe(true);
});
