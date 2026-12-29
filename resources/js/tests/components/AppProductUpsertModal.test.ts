import { enableAutoUnmount, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import AppProductUpsertModal from '../../components/organisms/AppProductUpsertModal.vue';
import AppWaterRouteSelectField from '../../components/organisms/AppWaterRouteSelectField.vue';
import AppBoatTypeSelectField from '../../components/ui/AppBoatTypeSelectField.vue';
import { quasarOptions } from '../../quasar.options';
import { i18n, setLocale } from '../../utilities/i18n';
import fr from '../../utilities/locales/fr';
import { button, settleDialogs } from '../mocks/dialogs';
import { localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

const program_id = 'program-1';
const product = { id: 'product-1', program_id, name: 'Rabaska', description: null, capacity: 10, boat_type_id: 'canoe', water_route_id: 'loop', banner_object_key: null };

enableAutoUnmount(afterEach);
beforeEach(() => {
    vi.useFakeTimers();
    setLocale('fr');
});
afterEach(() => {
    vi.useRealTimers();
});

const input = (label: string) => document.querySelector<HTMLInputElement>(`.q-dialog input[aria-label="${label}"]`)!;
const fieldOf = (label: string) => input(label).closest('.q-field')!;

async function type(label: string, value: string): Promise<void> {
    input(label).value = value;
    input(label).dispatchEvent(new Event('input'));
    await settleDialogs();
}

const fields = [
    { list: 'water_routes', column: 'water_route_id', label: fr.productsList.waterRoute, shown: fr.programsControl.waterRouteNotFound },
    { list: 'boat_types', column: 'boat_type_id', label: fr.productsList.boatType, shown: fr.programsControl.boatTypeNotFound },
] as const;

it.each(fields.flatMap((field) => [{ ...field, mode: 'new' as const }, { ...field, mode: 'saved' as const }]))(
    'does not save a $mode product whose choice in « $label » was deleted meanwhile, until it is cleared',
    async ({ list, column, label, shown, mode }) => {
        const lists = {
            water_routes: localCollection([{ id: 'loop', program_id, name: 'Boucle' }]),
            boat_types: localCollection([{ id: 'canoe', program_id, name: 'Canot' }]),
        };
        const products = localCollection<{ id: string }>(mode === 'saved' ? [product] : []);
        mocks.context = {
            activeProgramIdRef: ref(program_id),
            collections: {
                products: shallowRef(products),
                boats: shallowRef(localCollection([])),
                water_routes: shallowRef(lists.water_routes),
                boat_types: shallowRef(lists.boat_types),
            },
        };
        const wrapper = mount(AppProductUpsertModal, {
            attachTo: document.body,
            global: { plugins: [[Quasar, quasarOptions], i18n] },
        });
        if (mode === 'saved') {
            wrapper.vm.openEditModal(product as never);
            await settleDialogs();
        } else {
            wrapper.vm.openCreateModal();
            await settleDialogs();
            await type(fr.productsList.capacity, '10');
            wrapper.getComponent(AppWaterRouteSelectField).vm.$emit('update:modelValue', 'loop');
            wrapper.getComponent(AppBoatTypeSelectField).vm.$emit('update:modelValue', 'canoe');
        }
        await type(fr.productsList.name, 'Grand rabaska');
        const before = structuredClone(products.toArray);

        lists[list].delete(list === 'water_routes' ? 'loop' : 'canoe');
        await settleDialogs();
        expect(input(label).value).toBe(shown);

        const save = mode === 'saved' ? fr.productsList.save : fr.productsList.create;
        button(save).click();
        await settleDialogs();
        expect(fieldOf(label).querySelector('[role="alert"]')?.textContent).toBe(fr.common.choiceGone);
        expect(document.activeElement).toBe(input(label));
        expect(products.toArray).toEqual(before);

        fieldOf(label).querySelector<HTMLElement>('.q-field__focusable-action')!.click();
        await settleDialogs();
        button(save).click();
        await settleDialogs();
        expect(products.toArray).toMatchObject([{ ...product, id: expect.any(String), name: 'Grand rabaska', [column]: null }]);
    },
);
