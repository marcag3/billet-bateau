import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import AppProductsPage from '../../pages/AppProductsPage.vue';
import AppTicketTypesPage from '../../pages/AppTicketTypesPage.vue';
import fr from '../../utilities/locales/fr';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => mocks.context }));

enableAutoUnmount(afterEach);

const program_id = 'program-1';

describe.each([
    { page: AppProductsPage, table: 'products', users: 'trips', column: 'product_id', reason: fr.productsList.deleteBlocked },
    { page: AppTicketTypesPage, table: 'ticket_types', users: 'booking_tickets', column: 'ticket_type_id', reason: fr.ticketTypesList.deleteBlocked },
])('the list of $table', ({ page, table, users, column, reason }) => {
    it('offers to delete only what no $users uses, once they are loaded, and says why for the others', async () => {
        const { collection, finish } = loadingCollection([{ id: 'user', program_id, [column]: 'used' }]);
        const rows = ['used', 'free'].map((id) => ({ id, program_id, name: id, title: id }));
        const others: Record<string, unknown> = { [table]: shallowRef(localCollection(rows)), [users]: shallowRef(collection) };
        mocks.context = {
            activeProgramIdRef: ref(program_id),
            collections: new Proxy({} as Record<string, unknown>, {
                get: (_, name: string) => (others[name] ??= shallowRef(localCollection())),
            }),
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
