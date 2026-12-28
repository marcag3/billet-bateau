import { createTransaction, type Transaction } from '@tanstack/db';
import { PowerSyncTransactor } from '@tanstack/powersync-db-collection';
import { LocalDataNotReadyError, readyCollection } from './local-writes';
import { getAppPowerSyncContext } from './app-powersync.runtime';
import type { PowerSyncCollectionKey, PowerSyncCollections } from './collection-factories';

/**
 * Makes one change of an action. A function that changes rows for several actions takes it as its first parameter: it
 * then cannot save anything on its own.
 */
export type WriteRow = <K extends PowerSyncCollectionKey>(
    name: K,
    change: (collection: PowerSyncCollections[K]) => Transaction,
) => void;

/**
 * Saves everything that one action of staff changes: all of it, or nothing when it throws, even if the app closes
 * meanwhile. The changes leave for the server with the same number, and it accepts or refuses them together, in their
 * order: a row comes before its children, and a departure starts after it got its boats.
 *
 * Read and check the rows before: the changes are made at once, without an `await` between them.
 *
 * It throws `LocalDataNotReadyError` when the database is closed.
 *
 * @returns What the action returns, once the device has saved it.
 */
export async function writeTogether<T>(action: (write: WriteRow) => T): Promise<T> {
    const database = getAppPowerSyncContext().powerSyncDbRef.value;
    if (!database) {
        throw new LocalDataNotReadyError();
    }

    let save!: () => void;
    let refuse!: (reason: unknown) => void;
    const saved = new Promise<void>((resolve, reject) => {
        save = resolve;
        refuse = reject;
    });

    // One for each change: TanStack DB merges the changes that a transaction makes to the same row, and the server would
    // receive the start of a departure with its creation, before its boats.
    const changes: Transaction[] = [];
    let isOver = false;
    const write: WriteRow = (name, change) => {
        if (isOver) {
            throw new Error('This change comes after its action was saved: remove the `await` before it.');
        }
        const transaction = createTransaction({ autoCommit: false, mutationFn: () => saved });
        changes.push(transaction);
        transaction.mutate(() => void change(readyCollection(name)));
    };

    let result: T;
    try {
        result = action(write);
    } catch (error: unknown) {
        changes.forEach((transaction) => transaction.rollback());
        throw error;
    } finally {
        isOver = true;
    }

    const mutations = changes.flatMap((transaction) => transaction.mutations);
    const shown = Promise.all(changes.map((transaction) => transaction.commit()));
    new PowerSyncTransactor({ database }).applyTransaction({ mutations } as unknown as Transaction).then(save, refuse);
    await shown;

    return result;
}
