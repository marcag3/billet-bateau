import type { CommonPowerSyncDatabase, CrudEntry } from "@powersync/common";
import { recordUploadNotices } from "./upload-notices";
import { clearUploadBlock } from "./upload-queue-block";
import type { PowerSyncUploadEntryResult } from "./upload-results";

/**
 * Handles the answer to each change once: the change leaves the queue in the transaction that keeps what staff must know
 * of it. Two tabs may send the same changes, when one sleeps in the middle: the server gives both the same answer, and
 * the second one finds the changes gone.
 *
 * The notices are written while the changes are there: PowerSync then restores the server state, and a row created
 * offline disappears with its name. A change that left the queue without a notice was accepted.
 *
 * @param db
 * @param entries the batch as it was sent
 * @param results the answer of the server, in the same order
 * @returns whether some were still in the queue: PowerSync must then hear that it moved on
 */
export async function settleAnswers(
    db: CommonPowerSyncDatabase,
    entries: CrudEntry[],
    results: PowerSyncUploadEntryResult[],
): Promise<boolean> {
    return db.writeTransaction(async (tx) => {
        const lastId = entries.at(-1)?.clientId ?? 0;
        // PowerSync never gives the number of a change to another one.
        const queued = await tx.getAll<{ id: number }>("SELECT id FROM ps_crud WHERE id <= ?", [lastId]);
        const waitingIds = new Set(queued.map(({ id }) => id));
        const positions = [...entries.keys()].filter((position) => waitingIds.has(entries[position]!.clientId));
        if (positions.length === 0) {
            return false;
        }

        await recordUploadNotices(tx, positions.map((position) => entries[position]!), positions.map((position) => results[position]!));
        await tx.execute("DELETE FROM ps_crud WHERE id <= ?", [lastId]);
        await clearUploadBlock(tx);

        return true;
    });
}
