import type { PowerSyncDatabase } from "@powersync/web";
import {
    collectionKeys,
    type PowerSyncCollectionKey,
} from "./collection-factories";
import { collectionRefs } from "./powersync-runtime-state";

const ROWS_CHECK_INTERVAL_MS = 15;

/** Past this, the page shows anyway: a table that cannot be read must not hide the others. */
const ROWS_PATIENCE_MS = 5_000;

async function waitUntilRead(
    db: PowerSyncDatabase,
    names: readonly PowerSyncCollectionKey[],
): Promise<void> {
    const trackingTables = names.flatMap((name) => {
        const collection = collectionRefs[name].value;

        return collection?.status === "ready"
            ? [collection.utils.getMeta().trackedTableName]
            : [];
    });
    if (trackingTables.length === 0) {
        return;
    }

    const findUnreadRow = `${trackingTables.map((table) => `SELECT 1 FROM ${table}`).join(" UNION ALL ")} LIMIT 1`;
    const deadline = Date.now() + ROWS_PATIENCE_MS;

    // A write lock: these tables are temporary when the tabs share one connection, and only the one that writes sees them.
    while (
        Date.now() < deadline &&
        (await db.writeLock((tx) => tx.getOptional(findUnreadRow))) !== null
    ) {
        await new Promise((resolve) => setTimeout(resolve, ROWS_CHECK_INTERVAL_MS));
    }
}

/**
 * Waits until the collections hold the rows that PowerSync received: until then, their lists look empty.
 * A collection that is already loaded finds the rows a moment later, in its tracking table, which it then
 * empties. Never rejects.
 *
 * @param db
 * @param names
 */
export async function waitForReceivedRows(
    db: PowerSyncDatabase,
    names: readonly PowerSyncCollectionKey[] = collectionKeys,
): Promise<void> {
    try {
        await waitUntilRead(db, names);
    } catch (error) {
        console.error("The arrival of the rows could not be followed:", error);
    }
}
