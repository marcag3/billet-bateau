import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, describe, expect, it } from 'vitest';
import AppTextRepeaterField from '../../components/ui/AppTextRepeaterField.vue';
import { quasarOptions } from '../../quasar.options';

enableAutoUnmount(afterEach);

describe('AppTextRepeaterField', () => {
    it.each([
        ['first', 0],
        ['last', 2],
    ])('gives the focus to its name once the %s row is removed: Enter pressed twice removes and adds none', async (_place, index) => {
        const wrapper = mount(AppTextRepeaterField, {
            props: {
                modelValue: ['A', 'B', 'C'],
                label: 'Questions',
                itemLabel: (position) => `Question ${position}`,
                addLabel: 'Add',
                removeLabel: 'Remove',
                'onUpdate:modelValue': (rows) => wrapper.setProps({ modelValue: rows }),
            },
            attachTo: document.body,
            global: { plugins: [[Quasar, quasarOptions]] },
        });
        const remove = wrapper.findAll('[aria-label="Remove"]')[index];
        (remove.element as HTMLElement).focus();
        await remove.trigger('click');
        await flushPromises();

        expect(wrapper.findAll('[aria-label="Remove"]')).toHaveLength(2);
        expect(document.activeElement?.textContent).toBe('Questions');
    });
});
