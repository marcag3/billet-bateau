import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shallowRef, type Component } from 'vue';
import AppProductSelectField from '../../components/organisms/AppProductSelectField.vue';
import AppWaterRouteSelectField from '../../components/organisms/AppWaterRouteSelectField.vue';
import AppBoatTypeSelectField from '../../components/ui/AppBoatTypeSelectField.vue';
import { quasarOptions } from '../../quasar.options';
import { i18n } from '../../utilities/i18n';
import en from '../../utilities/locales/en';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ collections: {} as Record<string, { value: unknown }> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext({ collections: mocks.collections }),
}));
vi.mock('../../composables/useConfirmDialog', () => ({
    useConfirmDialog: () => ({ confirm: ({ onOk }: { onOk: () => void }) => onOk() }),
}));

enableAutoUnmount(afterEach);

const programId = 'program-1';
const records = [
    { id: 'used', program_id: programId, name: 'Loop' },
    { id: 'unused', program_id: programId, name: 'Harbour' },
];

beforeEach(() => {
    Object.assign(mocks.collections, {
        water_routes: shallowRef(localCollection(records)),
        products: shallowRef(localCollection([{ id: 'product-1', program_id: programId, water_route_id: 'used' }])),
        voyages: shallowRef(localCollection([{ id: 'voyage-1', program_id: programId, water_route_id: 'sailed' }])),
        boat_types: shallowRef(localCollection(records)),
        boats: shallowRef(localCollection([{ id: 'boat-1', program_id: programId, boat_type_id: 'used' }])),
    });
});

describe.each([
    { field: AppProductSelectField, collection: 'products', label: 'Loop · Capacity not set' },
    { field: AppWaterRouteSelectField, collection: 'water_routes', label: 'Loop' },
    { field: AppBoatTypeSelectField, collection: 'boat_types', label: 'Loop' },
])('the $collection field while its options load', ({ field, collection, label }) => {
    it('keeps the choice, shows neither an id nor an action on it, then shows its name', async () => {
        const { collection: rows, finish } = loadingCollection(records);
        mocks.collections[collection] = shallowRef(rows);
        const wrapper = mount(field, {
            props: { modelValue: 'used', programId, label: 'Field' },
            global: { plugins: [[Quasar, quasarOptions], i18n] },
        });
        await flushPromises();
        expect(wrapper.emitted('update:modelValue')).toBeUndefined();
        expect(wrapper.text()).not.toContain('used');
        expect(wrapper.find('.q-spinner').exists()).toBe(true);
        expect(wrapper.find('[aria-label^="Delete"]').exists()).toBe(false);

        finish();
        await flushPromises();
        expect(wrapper.emitted('update:modelValue')).toBeUndefined();
        expect(wrapper.text()).toContain(label);
        expect(wrapper.find('.q-spinner').exists()).toBe(false);
    });
});

describe('a chosen record that is gone', () => {
    async function mountField(field: Component) {
        const wrapper = mount(field, {
            props: { modelValue: 'gone', programId, label: 'Field' },
            global: { plugins: [[Quasar, quasarOptions], i18n] },
        });
        await flushPromises();
        return wrapper;
    }

    it.each([
        { field: AppWaterRouteSelectField, missing: en.programsControl.waterRouteNotFound },
        { field: AppBoatTypeSelectField, missing: en.programsControl.boatTypeNotFound },
        { field: AppProductSelectField, missing: en.programsControl.productNotFound },
    ])('stays chosen in its field, which says « $missing »', async ({ field, missing }) => {
        const wrapper = await mountField(field);
        expect(wrapper.text()).toContain(missing);
        expect(wrapper.find('[aria-label^="Edit"]').exists()).toBe(false);
        expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    });
});

describe.each([
    { field: AppWaterRouteSelectField, users: 'products', reason: en.waterRoutesList.deleteBlockedByProduct },
    { field: AppWaterRouteSelectField, users: 'voyages', reason: en.waterRoutesList.deleteBlocked },
    { field: AppBoatTypeSelectField, users: 'boats', reason: en.boatTypesList.deleteBlocked },
    { field: AppBoatTypeSelectField, users: 'products', reason: en.boatTypesList.deleteBlockedByProduct },
])('while the $users load', ({ field, users, reason }) => {
    it('does not offer to delete what they may use, then says why in the form of the record', async () => {
        const { collection, finish } = loadingCollection([{ id: 'user-1', program_id: programId, water_route_id: 'used', boat_type_id: 'used' }]);
        Object.assign(mocks.collections, { boats: shallowRef(localCollection()), [users]: shallowRef(collection) });
        const wrapper = mount(field, {
            props: { modelValue: 'used', programId, label: 'Field', hint: 'A hint' },
            attachTo: document.body,
            global: { plugins: [[Quasar, quasarOptions], i18n], stubs: { AppWaterRouteForm: true, AppBoatTypeForm: true } },
        });
        await flushPromises();
        expect(wrapper.find('[aria-label="Edit: Loop"]').exists()).toBe(true);
        expect(wrapper.find('[aria-label="Delete: Loop"]').exists()).toBe(false);
        expect(wrapper.text()).not.toContain(reason);

        finish();
        await flushPromises();
        expect(wrapper.find('[aria-label="Delete: Loop"]').exists()).toBe(false);
        expect(wrapper.text()).toContain('A hint');

        await wrapper.get('[aria-label="Edit: Loop"]').trigger('click');
        await flushPromises();
        expect(document.querySelector('[role="dialog"]')?.textContent).toContain(reason);
    });
});

describe.each([
    { field: AppWaterRouteSelectField, collection: 'water_routes', form: 'AppWaterRouteForm', addLabel: 'New water route' },
    { field: AppBoatTypeSelectField, collection: 'boat_types', form: 'AppBoatTypeForm', addLabel: 'New boat type' },
])('the actions next to the $collection field', ({ field, collection, form, addLabel }) => {
    async function mountField(modelValue: string | null) {
        const wrapper = mount(field, {
            props: {
                modelValue,
                programId,
                label: 'Field',
                'onUpdate:modelValue': (value: string | null) => wrapper.setProps({ modelValue: value }),
            },
            attachTo: document.body,
            global: { plugins: [[Quasar, quasarOptions], i18n], stubs: { [form]: true } },
        });
        await flushPromises();
        const actions = () => wrapper.findAll('button[aria-label]').map((button) => button.attributes('aria-label'));

        return { wrapper, actions };
    }

    it('name the chosen record, and delete only one that nothing uses', async () => {
        const { wrapper, actions } = await mountField(null);
        expect(actions()).toEqual([addLabel]);

        await wrapper.setProps({ modelValue: 'used' });
        expect(actions()).toEqual(['Edit: Loop', addLabel]);

        await wrapper.setProps({ modelValue: 'unused' });
        expect(actions()).toEqual(['Edit: Harbour', 'Delete: Harbour', addLabel]);
    });

    it('open the form of the chosen record', async () => {
        const { wrapper } = await mountField('used');

        await wrapper.get('[aria-label="Edit: Loop"]').trigger('click');
        await flushPromises();

        expect(wrapper.getComponent({ name: form }).props()).toMatchObject(
            collection === 'water_routes' ? { waterRouteId: 'used' } : { boatTypeId: 'used', initialName: 'Loop' },
        );
    });

    it('delete the chosen record, empty the field and give it the focus', async () => {
        const { wrapper, actions } = await mountField('unused');
        const remove = wrapper.get<HTMLElement>('[aria-label="Delete: Harbour"]');
        remove.element.focus();

        await remove.trigger('click');
        await flushPromises();

        const { value } = mocks.collections[collection] as { value: ReturnType<typeof localCollection> };
        expect([...value.keys()]).toEqual(['used']);
        expect(wrapper.props('modelValue')).toBeNull();
        expect(actions()).toEqual([addLabel]);
        expect(wrapper.get('.q-select').element.contains(document.activeElement)).toBe(true);
        expect(document.activeElement?.getAttribute('role')).toBe('combobox');
    });
});

it('takes the button away once a voyage uses the route, and keeps the hint', async () => {
    const { value } = mocks.collections.voyages as { value: ReturnType<typeof localCollection<Record<string, unknown>>> };
    const wrapper = mount(AppWaterRouteSelectField, {
        props: { modelValue: 'unused', programId, label: 'Field', hint: 'A hint' },
        global: { plugins: [[Quasar, quasarOptions], i18n] },
    });
    await flushPromises();
    expect(wrapper.find('[aria-label="Delete: Harbour"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('A hint');

    value.insert({ id: 'voyage-2', program_id: programId, water_route_id: 'unused' });
    await flushPromises();
    expect(wrapper.find('[aria-label="Delete: Harbour"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('A hint');
});
