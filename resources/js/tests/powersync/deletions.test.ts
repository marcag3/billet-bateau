import { beforeEach, describe, expect, it, vi } from 'vitest';
import { shallowRef } from 'vue';
import { deleteUnused, type BlockableTable } from '../../powersync/deletions';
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

/** The tables that may use the row are empty, except the one of the test. */
function open(table: BlockableTable, usersTable: string, users: unknown) {
    const rows = localCollection<Row>([{ id: 'used' }, { id: 'unused' }]);
    mocks.collections = { [table]: shallowRef(rows), [usersTable]: shallowRef(users) };

    return () => rows.toArray.map(({ id }) => id).sort();
}

beforeEach(() => setLocale('fr'));

describe.each([
    ['trips', 'bookings', { trip_id: 'used', deleted_at: '2026-07-01T14:00:00Z' }, 'Cette sortie a des réservations, annulées ou non. Elle ne peut pas être supprimée.'],
    ['products', 'trips', { product_id: 'used' }, 'Des sorties utilisent ce produit. Il ne peut pas être supprimé.'],
    ['products', 'template_day_slots', { product_id: 'used' }, 'Une journée type utilise ce produit. Il ne peut pas être supprimé.'],
    ['ticket_types', 'booking_tickets', { ticket_type_id: 'used', released_at: '2026-07-01T14:00:00Z' }, 'Des réservations, annulées ou non, utilisent ce type de billet. Il ne peut pas être supprimé.'],
    ['water_routes', 'voyages', { water_route_id: 'used' }, 'Un voyage utilise ce parcours. Il ne peut pas être supprimé.'],
    ['water_routes', 'products', { water_route_id: 'used' }, 'Un produit utilise ce parcours. Il ne peut pas être supprimé.'],
    ['boat_types', 'boats', { boat_type_id: 'used', retired_at: '2026-07-01T14:00:00Z' }, 'Un bateau, en service ou non, utilise ce type. Il ne peut pas être supprimé.'],
    ['boat_types', 'products', { boat_type_id: 'used' }, 'Un produit utilise ce type. Il ne peut pas être supprimé.'],
] as const)('the deletion of %s that %s use', (table, usersTable, user, reason) => {
    it('is refused on the device while another row uses it, and says why', async () => {
        const ids = open(table, usersTable, localCollection<Row>([{ id: 'user', ...user }]));

        const deletion = deleteUnused(table, 'used');
        await expect(deletion).rejects.toThrow(UserFacingError);
        await expect(deletion).rejects.toThrow(reason);
        expect(ids()).toEqual(['unused', 'used']);

        await deleteUnused(table, 'unused');
        expect(ids()).toEqual(['used']);
    });

    it('waits until the rows that may use it are loaded', async () => {
        const { collection, finish } = loadingCollection<Row>([{ id: 'user', ...user }]);
        const ids = open(table, usersTable, collection);

        const deletion = deleteUnused(table, 'used');
        finish();

        await expect(deletion).rejects.toThrow(reason);
        expect(ids()).toEqual(['unused', 'used']);
    });

    it('is refused while the data is not there', async () => {
        const ids = open(table, usersTable, null);

        await expect(deleteUnused(table, 'unused')).rejects.toThrow(LocalDataNotReadyError);
        expect(ids()).toEqual(['unused', 'used']);
    });
});

it('refuses to delete a ticket type that another one depends on, until that one is gone', async () => {
    const ticketTypes = localCollection<Row>([{ id: 'adult' }, { id: 'child', depends_on_ticket_type_id: 'adult' }]);
    mocks.collections = { ticket_types: shallowRef(ticketTypes) };

    await expect(deleteUnused('ticket_types', 'adult')).rejects.toThrow('Un autre type de billet dépend de celui-ci. Il ne peut pas être supprimé.');
    await deleteUnused('ticket_types', 'child');
    await deleteUnused('ticket_types', 'adult');

    expect(ticketTypes.size).toBe(0);
});
