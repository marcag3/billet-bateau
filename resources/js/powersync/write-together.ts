import { createTransaction, type Transaction } from '@tanstack/db';
import { PowerSyncTransactor } from '@tanstack/powersync-db-collection';
import { LocalDataNotReadyError } from './local-writes';
import { getAppPowerSyncContext } from './app-powersync.runtime';

/**
 * Saves changes to several collections in one transaction of the local database: all of them, or none when it throws.
 * It throws `LocalDataNotReadyError` when the database is closed.
 *
 * @param mutate Makes the changes, and returns their transactions.
 */
export async function writeTogether(mutate: () => Transaction[]): Promise<void> {
    const database = getAppPowerSyncContext().powerSyncDbRef.value;
    if (!database) {
        throw new LocalDataNotReadyError();
    }

    const changes = createTransaction({
        autoCommit: false,
        mutationFn: ({ transaction }) => new PowerSyncTransactor({ database }).applyTransaction(transaction),
    });
    changes.mutate(() => void mutate());
    await changes.commit();
}
