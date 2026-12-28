import { beforeEach, describe, expect, it, vi } from 'vitest';
import { shallowRef } from 'vue';
import { DELETION_RULES, deleteUnused, type BlockableTable } from '../../powersync/deletions';
import { LocalDataNotReadyError } from '../../powersync/local-writes';
import { setLocale } from '../../utilities/i18n';
import { UserFacingError } from '../../utilities/user-facing-error';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ collections: {} as Record<string, { value: unknown }> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext({ collections: mocks.collections }),
}));

type Row = { id: string } & Record<string, unknown>;

function open(table: BlockableTable, users: unknown) {
    const rows = localCollection<Row>([{ id: 'used' }, { id: 'unused' }]);
    mocks.collections = { [table]: shallowRef(rows), [DELETION_RULES[table].users]: shallowRef(users) };

    return () => rows.toArray.map(({ id }) => id).sort();
}

beforeEach(() => setLocale('fr'));

describe.each([
    ['trips', { trip_id: 'used', deleted_at: '2026-07-01T14:00:00Z' }, 'Cette sortie a des réservations, annulées ou non. Elle ne peut pas être supprimée.'],
    ['products', { product_id: 'used' }, 'Des sorties utilisent ce produit. Il ne peut pas être supprimé.'],
    ['ticket_types', { ticket_type_id: 'used', released_at: '2026-07-01T14:00:00Z' }, 'Des réservations, annulées ou non, utilisent ce type de billet. Il ne peut pas être supprimé.'],
    ['water_routes', { water_route_id: 'used' }, 'Un voyage utilise ce parcours. Il ne peut pas être supprimé.'],
] as const)('the deletion of %s', (table, user, reason) => {
    it('is refused on the device while another row uses it, and says why', async () => {
        const ids = open(table, localCollection<Row>([{ id: 'user', ...user }]));

        const deletion = deleteUnused(table, 'used');
        await expect(deletion).rejects.toThrow(UserFacingError);
        await expect(deletion).rejects.toThrow(reason);
        expect(ids()).toEqual(['unused', 'used']);

        await deleteUnused(table, 'unused');
        expect(ids()).toEqual(['used']);
    });

    it('waits until the rows that may use it are loaded', async () => {
        const { collection, finish } = loadingCollection<Row>([{ id: 'user', ...user }]);
        const ids = open(table, collection);

        const deletion = deleteUnused(table, 'used');
        finish();

        await expect(deletion).rejects.toThrow(reason);
        expect(ids()).toEqual(['unused', 'used']);
    });

    it('is refused while the data is not there', async () => {
        const ids = open(table, null);

        await expect(deleteUnused(table, 'unused')).rejects.toThrow(LocalDataNotReadyError);
        expect(ids()).toEqual(['unused', 'used']);
    });
});
