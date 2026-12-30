import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { Quasar, Screen } from 'quasar';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { h, nextTick } from 'vue';
import { createI18n } from 'vue-i18n';
import AppControlAdminTable from '../../components/control-panel/AppControlAdminTable.vue';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';

const rows = [
    { id: '1', name: 'Sam', seats: 2, isCancelled: true },
    { id: '2', name: 'Julie', seats: 3, isCancelled: false },
];

enableAutoUnmount(afterEach);
afterEach(() => {
    Screen.lt.sm = false;
});

function mountTable({
    isPhone = false,
    props = {},
    attachTo,
}: { isPhone?: boolean; props?: Record<string, unknown>; attachTo?: HTMLElement } = {}) {
    Screen.lt.sm = isPhone;

    return mount(AppControlAdminTable, {
        attachTo,
        props: {
            rows,
            columns: [
                { name: 'name', label: 'Nom', field: 'name', sortable: true },
                { name: 'seats', label: 'Places', field: 'seats', sortable: true },
                { name: 'phone', label: 'Téléphone', field: 'phone' },
                { name: 'actions', label: 'Actions', field: 'id' },
            ],
            defaultSortColumn: 'name',
            rowName: (row) => String(row.name),
            rowClass: (row) => (row.isCancelled === true ? 'bg-grey-2' : ''),
            ...props,
        },
        slots: {
            'cell-seats': ({ row }: { row: { seats: number } }) => `${row.seats} places`,
            'cell-actions': () => h('button', { class: 'cancel' }, 'Annuler'),
        },
        global: {
            plugins: [
                [Quasar, quasarOptions],
                createI18n({ legacy: false, locale: 'fr', messages: { fr } }),
            ],
        },
    });
}

describe('AppControlAdminTable', () => {
    it('announces an empty search once the typing pauses, and only when the message changes', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const wrapper = mountTable({ props: { searchPlaceholder: 'Rechercher', noDataLabel: 'Rien.' } });
        const status = wrapper.get('[role="status"]');

        await wrapper.setProps({ rows: [], search: 'j' });
        await wrapper.setProps({ hiddenMatches: [{ text: '3 trouvées', count: 3, reveal: () => {} }] });
        vi.advanceTimersByTime(900);
        await wrapper.setProps({ search: 'ju', hiddenMatches: [{ text: '2 trouvées', count: 2, reveal: () => {} }] });
        vi.advanceTimersByTime(900);
        await nextTick();
        expect(status.text()).toBe('');

        vi.advanceTimersByTime(100);
        await nextTick();
        expect(status.text()).toBe('Rien. 2 trouvées');

        await wrapper.setProps({ rows, search: 'jul' });
        expect(status.text()).toBe('');
        vi.useRealTimers();
    });

    it('shows a table that opens a row by a click, but not by a click on an action', async () => {
        const wrapper = mountTable();
        const [julie, sam] = wrapper.findAll('tbody tr');

        expect(wrapper.find('article').exists()).toBe(false);
        expect(julie.text()).toContain('3 places');
        expect(julie.classes()).not.toContain('bg-grey-2');
        expect(sam.classes()).toContain('bg-grey-2');

        await julie.get('.cancel').trigger('click');
        expect(wrapper.emitted('rowClick')).toBeUndefined();

        await julie.trigger('click');
        expect(wrapper.emitted('rowClick')).toEqual([[rows[1]]]);
    });

    it('opens a row once from the button in its first cell, for the keyboard', async () => {
        const wrapper = mountTable();
        const button = wrapper.get('tbody td:first-child button');

        expect(button.text()).toBe('Julie');
        expect(button.attributes('aria-label')).toBe('Ouvrir : Julie');

        await button.trigger('click');
        expect(wrapper.emitted('rowClick')).toEqual([[rows[1]]]);
    });

    it.each([{ isPhone: false }, { isPhone: true }])(
        'moves the focus of a removed row to the next one (phone: $isPhone)',
        async ({ isPhone }) => {
            const wrapper = mountTable({ isPhone, attachTo: document.body });
            wrapper.get<HTMLElement>('.cancel').element.focus();

            await wrapper.setProps({ rows: [rows[0]] });
            await flushPromises();

            expect(document.activeElement?.closest(isPhone ? 'article' : 'tr')?.textContent).toContain('Sam');
        },
    );

    it('shows a card per row on a phone, with the label of each value and the actions', async () => {
        const wrapper = mountTable({ isPhone: true });
        const [julie, sam] = wrapper.findAll('article');

        expect(wrapper.find('table').exists()).toBe(false);
        expect(julie.findAll('dt').map((label) => label.text())).toEqual(['Nom', 'Places', 'Téléphone']);
        expect(julie.findAll('dd').map((value) => value.text())).toEqual(['Julie', '3 places', '—']);
        expect(sam.classes()).toContain('bg-grey-2');

        await julie.get('.cancel').trigger('click');
        expect(wrapper.emitted('rowClick')).toBeUndefined();

        await julie.get('button[aria-label="Ouvrir : Julie"]').trigger('click');
        expect(wrapper.emitted('rowClick')).toEqual([[rows[1]]]);
    });

    it('sorts the cards without the header of the table', async () => {
        const wrapper = mountTable({ isPhone: true });
        const names = () => wrapper.findAll('article dd:first-of-type').map((name) => name.text());
        const sort = wrapper.getComponent({ name: 'QSelect' });

        expect(sort.props('options').map(({ label }: { label: string }) => label)).toEqual(['Nom', 'Places']);
        expect(names()).toEqual(['Julie', 'Sam']);

        sort.vm.$emit('update:modelValue', 'seats');
        await nextTick();
        expect(names()).toEqual(['Sam', 'Julie']);

        await wrapper.get('button[aria-label="Ordre décroissant"]').trigger('click');
        expect(names()).toEqual(['Julie', 'Sam']);
    });

    describe.each([{ isPhone: false }, { isPhone: true }])('with more rows than a page holds (phone: $isPhone)', ({ isPhone }) => {
        const season = Array.from({ length: 60 }, (_, index) => ({ id: String(index), name: `Client ${index + 10}` }));

        function openSeason(props: Record<string, unknown> = {}) {
            const wrapper = mountTable({ isPhone, attachTo: document.body, props: { rows: season, ...props } });
            const next = () => wrapper.get('.q-table__bottom button:nth-last-child(2)').trigger('click');

            return { wrapper, next, shown: () => wrapper.findAll(isPhone ? 'article' : 'tbody tr').map((row) => /Client \d+/.exec(row.text())?.[0]) };
        }

        it('draws the first ones, and the next ones on demand', async () => {
            const { shown, next } = openSeason();

            expect([shown().length, shown()[0]]).toEqual([25, 'Client 10']);
            await next();
            expect([shown().length, shown()[0]]).toEqual([25, 'Client 35']);
        });

        it('has no pager for the rows of a day', () => {
            const { wrapper, shown } = openSeason({ rows: season.slice(0, 25) });

            expect(shown()).toHaveLength(25);
            expect(wrapper.find('.q-table__bottom').exists()).toBe(false);
        });

        it.each([
            ['a search', { search: 'client' }],
            ['a filter', { filterValues: ['cancelled'] }],
        ])('goes back to the first page for %s, but not for a row that another device changed', async (_what, change) => {
            const { wrapper, shown, next } = openSeason({ filterValues: [] });
            await next();

            await wrapper.setProps({ rows: [...season], filterValues: [] });
            expect(shown()[0]).toBe('Client 35');

            await wrapper.setProps(change);
            expect(shown()[0]).toBe('Client 10');
        });

        it('moves the focus to a row of another page', async () => {
            const { wrapper } = openSeason();

            await wrapper.vm.focusRow('59');

            expect(document.activeElement?.getAttribute('aria-label')).toBe('Ouvrir : Client 69');
        });
    });

    it('does not offer to open rows that have no name', () => {
        const props = { rowName: undefined };

        expect(mountTable({ props }).find('tr.cursor-pointer').exists()).toBe(false);
        expect(mountTable({ props, isPhone: true }).find('button[aria-label^="Ouvrir"]').exists()).toBe(false);
    });
});
