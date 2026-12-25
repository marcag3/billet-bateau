import { createTransaction, type Transaction } from '@tanstack/db';
import { PowerSyncTransactor } from '@tanstack/powersync-db-collection';
import type { PowerSyncDatabase } from '@powersync/web';

/**
 * Saves changes to several collections in one transaction of the local database: all of them, or none when it throws.
 *
 * @param mutate Makes the changes, and returns their transactions.
 */
export async function writeTogether(database: PowerSyncDatabase, mutate: () => Transaction[]): Promise<void> {
    const changes = createTransaction({
        autoCommit: false,
        mutationFn: ({ transaction }) => new PowerSyncTransactor({ database }).applyTransaction(transaction),
    });
    changes.mutate(() => void mutate());
    await changes.commit();
}
