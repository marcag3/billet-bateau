import { enableAutoUnmount, flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent } from 'vue';
import AppEmptyListRow from '../../components/ui/AppEmptyListRow.vue';
import AppEntityList from '../../components/ui/AppEntityList.vue';
import AppEntityListItem from '../../components/ui/AppEntityListItem.vue';
import { quasarOptions } from '../../quasar.options';
import { i18n } from '../../utilities/i18n';

enableAutoUnmount(afterEach);

const global = { plugins: [[Quasar, quasarOptions], i18n] as never[], stubs: { RouterLink: RouterLinkStub } };

const List = defineComponent({
    components: { AppEmptyListRow, AppEntityList, AppEntityListItem },
    props: { names: { type: Array, required: true } },
    template: `
        <AppEntityList>
            <AppEmptyListRow :rows="names" message="Nothing" />
            <AppEntityListItem v-for="name in names" :key="name" :title="name" />
        </AppEntityList>`,
});

describe('AppEntityListItem', () => {
    it('opens and deletes with two separate buttons, and names what it deletes', async () => {
        const wrapper = mount(AppEntityListItem, { props: { title: 'Adult' }, global });
        const [open, remove] = wrapper.findAll('button');

        expect(wrapper.find('[role="button"], button button').exists()).toBe(false);
        expect(open.text()).toBe('Adult');
        expect(remove.attributes('aria-label')).toBe('Delete: Adult');

        await open.trigger('click');
        expect(wrapper.emitted('delete')).toBeUndefined();
        await remove.trigger('click');
        expect(wrapper.emitted()).toMatchObject({ open: [[]], delete: [[]] });
    });

    it('is a link when the record has a page', () => {
        const to = { name: 'template-days.edit' };
        const wrapper = mount(AppEntityListItem, { props: { title: 'Summer', to }, global });

        expect(wrapper.getComponent(RouterLinkStub).props('to')).toEqual(to);
        expect(wrapper.findAll('button')).toHaveLength(1);
    });

    it('describes the record with its caption, and has no « Delete » when the record is deleted elsewhere', () => {
        const wrapper = mount(AppEntityListItem, {
            props: { title: 'Summer', caption: 'June 15', noDelete: true },
            global,
            attachTo: document.body,
        });
        const [open, ...others] = wrapper.findAll('button');

        expect(others).toHaveLength(0);
        expect(document.getElementById(open.attributes('aria-describedby') ?? '')?.textContent).toBe('June 15');
    });

    it('says why the record cannot be deleted in place of the button, to a screen reader too', () => {
        const wrapper = mount(AppEntityListItem, {
            props: { title: 'Rabaska', caption: '10 seats', deletionBlock: 'Trips use this product.' },
            global,
            attachTo: document.body,
        });
        const [open, ...others] = wrapper.findAll('button');

        expect(others).toHaveLength(0);
        expect(document.getElementById(open.attributes('aria-describedby') ?? '')?.textContent).toBe('10 seatsTrips use this product.');
    });

    it('moves the focus of a deleted row to the next one, else to the one before, else to the empty list', async () => {
        const wrapper = mount(List, { props: { names: ['A', 'B', 'C'] }, global, attachTo: document.body });
        const deleteRow = async (name: string, names: string[]) => {
            wrapper.get<HTMLElement>(`[aria-label="Delete: ${name}"]`).element.focus();
            await wrapper.setProps({ names });
            await flushPromises();
        };

        await deleteRow('B', ['A', 'C']);
        expect(document.activeElement?.textContent?.trim()).toBe('C');

        await deleteRow('C', ['A']);
        expect(document.activeElement?.textContent?.trim()).toBe('A');

        await deleteRow('A', []);
        expect(document.activeElement).toBe(wrapper.element);
        expect(wrapper.text()).toBe('Nothing');
    });

    it('leaves the focus alone when another row goes away', async () => {
        const wrapper = mount(List, { props: { names: ['A', 'B'] }, global, attachTo: document.body });
        const kept = wrapper.get<HTMLElement>('[aria-label="Delete: B"]').element;
        kept.focus();

        await wrapper.setProps({ names: ['B'] });
        await flushPromises();

        expect(document.activeElement).toBe(kept);
    });
});
