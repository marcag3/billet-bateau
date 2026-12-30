import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import AppProductsPage from '../../pages/AppProductsPage.vue';
import AppTicketTypesPage from '../../pages/AppTicketTypesPage.vue';
import fr from '../../utilities/locales/fr';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

enableAutoUnmount(afterEach);

const program_id = 'program-1';

describe.each([
    { page: AppProductsPage, table: 'products', users: 'trips', column: 'product_id', reason: fr.productsList.inUse },
    { page: AppProductsPage, table: 'products', users: 'template_day_slots', column: 'product_id', reason: fr.productsList.inUseByTemplateDay },
    { page: AppTicketTypesPage, table: 'ticket_types', users: 'booking_tickets', column: 'ticket_type_id', reason: fr.ticketTypesList.inUse },
])('the list of $table with its $users', ({ page, table, users, column, reason }) => {
    it('offers to delete only what no $users uses, once they are loaded, and says why for the others', async () => {
        const { collection, finish } = loadingCollection([{ id: 'user', program_id, [column]: 'used' }]);
        const rows = ['used', 'free'].map((id) => ({ id, program_id, name: id, title: id }));
        mocks.context = {
            activeProgramIdRef: ref(program_id),
            collections: { [table]: shallowRef(localCollection(rows)), [users]: shallowRef(collection) },
        };
        const wrapper = mountPage(page);
        const deletions = () => wrapper.findAll('[aria-label^="Supprimer"]').map((button) => button.attributes('aria-label'));
        await flushPromises();
        expect(deletions()).toEqual([]);
        expect(wrapper.text()).not.toContain(reason);

        finish();
        await flushPromises();
        expect(deletions()).toEqual(['Supprimer : free'].map((label) => expect.stringMatching(label.replace(' :', '\\s?:'))));
        expect(wrapper.findAll('li, .q-item').filter((row) => row.text().includes(reason)).length).toBeGreaterThan(0);
    });
});
