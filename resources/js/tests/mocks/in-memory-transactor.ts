import type { CommonPowerSyncDatabase } from '@powersync/common';
import type { PendingMutation } from '@tanstack/db';
import { vi } from 'vitest';

type LocalUtils = { acceptMutations: (transaction: unknown) => void };

/**
 * Called with the changes of an action before the device saves them. Make it reject for a device that refuses them, or
 * wait.
 */
export const saveAction = vi.fn<(mutations: PendingMutation[]) => Promise<void>>(async () => undefined);

/** Saves what `writeTogether()` changes in the collections of `localCollection()`: all of it, or nothing. */
export class InMemoryTransactor {
    constructor(public readonly options: { database: CommonPowerSyncDatabase }) {}

    async applyTransaction({ mutations }: { mutations: PendingMutation[] }): Promise<void> {
        await saveAction(mutations);
        for (const collection of new Set(mutations.map((mutation) => mutation.collection))) {
            (collection.utils as unknown as LocalUtils).acceptMutations({ mutations });
        }
    }
}
