import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { Quasar, QSelect } from 'quasar';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Component } from 'vue';
import AppMultiSelect from '../../components/molecules/AppMultiSelect.vue';
import AppSingleSelect from '../../components/molecules/AppSingleSelect.vue';
import { failedLists } from '../../powersync/failed-lists';
import { quasarOptions } from '../../quasar.options';
import { i18n, setLocale } from '../../utilities/i18n';
import fr from '../../utilities/locales/fr';

const LOST_ID = '01mazhy4dmvh6658cqnacdm73b';
const MISSING = 'Bateau introuvable';
const boats = [
    { value: LOST_ID, label: 'Alouette' },
    { value: 'other', label: 'Goéland' },
];
const others = boats.slice(1);

enableAutoUnmount(afterEach);
beforeEach(() => setLocale('fr'));
afterEach(() => {
    failedLists.value = new Set();
});

describe.each([
    { name: 'AppSingleSelect', select: AppSingleSelect, chosen: LOST_ID, empty: [{ modelValue: null }, { modelValue: '' }] },
    { name: 'AppMultiSelect', select: AppMultiSelect, chosen: [LOST_ID], empty: [{ modelValue: [] }] },
] as { name: string; select: Component; chosen: unknown; empty: { modelValue: unknown }[] }[])('$name', ({ select, chosen, empty }) => {
    function mountSelect(props: object) {
        const wrapper = mount(select, {
            props: { modelValue: chosen, label: 'Bateau', missingLabel: MISSING, ...props } as never,
            attachTo: document.body,
            global: { plugins: [[Quasar, quasarOptions], i18n] },
        });

        return {
            wrapper,
            shown: () => wrapper.findAll('.q-select__selected-value, .q-chip__content .ellipsis').map((name) => name.text()).join(', '),
            isSpinning: () => wrapper.find('.q-spinner').exists(),
            set: (changed: object) => wrapper.setProps(changed as never),
        };
    }

    it('says that the chosen row is gone, without its id, and keeps it chosen', async () => {
        const { wrapper, shown } = mountSelect({ options: others });
        await flushPromises();

        expect(shown()).toBe(MISSING);
        expect(wrapper.html()).not.toContain(LOST_ID);
        expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    });

    it('says it too when the row leaves while the field is open, and names it again when it comes back', async () => {
        const { shown, set } = mountSelect({ options: boats });
        expect(shown()).toBe('Alouette');

        await set({ options: others });
        expect(shown()).toBe(MISSING);

        await set({ options: [...others, { value: LOST_ID, label: 'Alouette II' }] });
        expect(shown()).toBe('Alouette II');
    });

    it('waits for the rows, then names the chosen one', async () => {
        const { wrapper, shown, isSpinning, set } = mountSelect({ options: null });
        expect([shown(), isSpinning()]).toEqual(['…', true]);
        expect(wrapper.html()).not.toContain(LOST_ID);

        await set({ options: boats });
        expect([shown(), isSpinning()]).toEqual(['Alouette', false]);
        expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    });

    it('stops waiting once a list has failed, and says neither that the row is gone nor its id', async () => {
        const { wrapper, shown, isSpinning, set } = mountSelect({ options: null });
        failedLists.value = new Set(['boats']);
        await flushPromises();
        expect([shown(), isSpinning()]).toEqual([fr.common.notLoaded, false]);
        expect(wrapper.html()).not.toContain(LOST_ID);

        await set({ options: boats });
        expect(shown()).toBe('Alouette');
    });

    it.each(empty)('shows nothing in place of its label without a choice: %j', async ({ modelValue }) => {
        const { wrapper, shown, set } = mountSelect({ options: null, modelValue });
        for (const options of [null, others]) {
            await set({ options });
            expect(shown()).toBe('');
            expect(wrapper.find('.q-field--float').exists()).toBe(false);
        }
    });

    it('never waits for choices that are written in the code', () => {
        failedLists.value = new Set(['boats']);
        const { shown, isSpinning } = mountSelect({ missingLabel: undefined, fixedOptions: boats });

        expect([shown(), isSpinning()]).toEqual(['Alouette', false]);
    });
});

it('keeps the name of the choice while the text typed hides it', async () => {
    const wrapper = mount(AppSingleSelect, {
        props: { modelValue: LOST_ID, options: boats, missingLabel: MISSING, label: 'Bateau', filterable: true },
        attachTo: document.body,
        global: { plugins: [[Quasar, quasarOptions], i18n] },
    });
    const field = wrapper.getComponent(QSelect);
    const search = async (typed: string) => {
        field.vm.$emit('filter', typed, (update: () => void) => update());
        await flushPromises();
        return (field.props('options') as { label: string }[]).map(({ label }) => label);
    };
    expect(await search('goel')).toEqual(['Goéland']);
    expect(wrapper.get('.q-field__native').text()).toBe('Alouette');

    // A sync changes a row while staff type: the menu still shows what they look for.
    await wrapper.setProps({ options: [...boats, { value: 'new', label: 'Goélette' }] });
    expect((field.props('options') as { label: string }[]).map(({ label }) => label)).toEqual(['Goéland', 'Goélette']);
    expect(wrapper.get('.q-field__native').text()).toBe('Alouette');
});

it('gives an empty list, not null, once every choice is cleared', async () => {
    const wrapper = mount(AppMultiSelect, {
        props: { modelValue: [LOST_ID], options: boats, missingLabel: MISSING, clearable: true },
        global: { plugins: [[Quasar, quasarOptions], i18n] },
    });
    await wrapper.get('.q-field__focusable-action').trigger('click');

    expect(wrapper.emitted('update:modelValue')).toEqual([[[]]]);
});

it('gives the chosen name to screen readers', () => {
    const { element } = mount(AppSingleSelect, {
        props: { modelValue: LOST_ID, options: others, missingLabel: MISSING, label: 'Bateau' },
        global: { plugins: [[Quasar, quasarOptions], i18n] },
    }).get<HTMLInputElement>('[role=combobox]');

    expect(element.value).toBe(MISSING);
});
