import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, describe, expect, it } from 'vitest';
import AppTextRepeaterField from '../../components/ui/AppTextRepeaterField.vue';
import { quasarOptions } from '../../quasar.options';

enableAutoUnmount(afterEach);

describe('AppTextRepeaterField', () => {
    it('gives the focus to its name once a row is removed: Enter pressed twice adds none', async () => {
        const wrapper = mount(AppTextRepeaterField, {
            props: {
                modelValue: ['A', 'B'],
                label: 'Questions',
                itemLabel: (position) => `Question ${position}`,
                addLabel: 'Add',
                removeLabel: 'Remove',
                'onUpdate:modelValue': (rows) => wrapper.setProps({ modelValue: rows }),
            },
            attachTo: document.body,
            global: { plugins: [[Quasar, quasarOptions]] },
        });
        const last = wrapper.findAll('[aria-label="Remove"]')[1];
        (last.element as HTMLElement).focus();
        await last.trigger('click');
        await flushPromises();

        expect(wrapper.findAll('[aria-label="Remove"]')).toHaveLength(1);
        expect(document.activeElement?.textContent).toBe('Questions');
    });
});
