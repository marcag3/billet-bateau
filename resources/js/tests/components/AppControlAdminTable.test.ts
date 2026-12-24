import { mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { expect, it } from 'vitest';
import AppControlAdminTable from '../../components/control-panel/AppControlAdminTable.vue';
import { quasarOptions } from '../../quasar.options';

it('gives each row the class chosen by the page', () => {
    const wrapper = mount(AppControlAdminTable, {
        props: {
            rows: [
                { id: '1', name: 'Julie', isCancelled: true },
                { id: '2', name: 'Sam', isCancelled: false },
            ],
            columns: [{ name: 'name', label: 'Name', field: 'name' }],
            defaultSortColumn: 'name',
            rowClass: (row) => (row.isCancelled === true ? 'bg-grey-2' : ''),
        },
        global: { plugins: [[Quasar, quasarOptions]] },
    });

    const [cancelled, active] = wrapper.findAll('tbody tr');

    expect(cancelled.text()).toBe('Julie');
    expect(cancelled.classes()).toContain('bg-grey-2');
    expect(active.classes()).not.toContain('bg-grey-2');
});
