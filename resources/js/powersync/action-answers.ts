import type { CommonPowerSyncDatabase } from "@powersync/common";
import { powerSyncDbRef } from "./powersync-runtime-state";

/** An action waits while its number is in the queue. Its notice, if any, is there before it leaves. */
const ANSWERS_SQL = `
    SELECT
        actions.value AS id,
        actions.value IN (SELECT tx_id FROM ps_crud) AS is_waiting,
        EXISTS (
            SELECT 1 FROM upload_notices, json_each(upload_notices.action_ids) AS answered
            WHERE upload_notices.outcome IN ('rejected', 'kept') AND answered.value = actions.value
        ) AS is_refused
    FROM json_each(?) AS actions`;

/**
 * Waits for the server to answer these actions, whichever tab sends them. Follows the local database, so nothing is
 * missed: neither an answer that came before the call, nor one that comes hours later. Never answers once the database
 * is closed.
 *
 * @param actionIds Of a `SavedChange`.
 * @param onAnswer Called once. A deletion whose row stays counts as refused.
 */
export function watchActionAnswer(
    db: CommonPowerSyncDatabase,
    actionIds: number[],
    onAnswer: (refusedCount: number) => void,
): void {
    const end = new AbortController();
    // Staff may dismiss the notice of one while the others wait.
    const refusedIds = new Set<unknown>();

    db.watch(
        ANSWERS_SQL,
        [JSON.stringify(actionIds)],
        {
            onResult: ({ array }) => {
                if (end.signal.aborted) {
                    return;
                }
                // A sign-out empties the queue too.
                if (powerSyncDbRef.value !== db) {
                    end.abort();
                    return;
                }
                array.filter(({ is_refused }) => is_refused === 1).forEach(({ id }) => refusedIds.add(id));
                if (!array.some(({ is_waiting }) => is_waiting === 1)) {
                    end.abort();
                    onAnswer(refusedIds.size);
                }
            },
            onError: (error) => {
                console.error("The answer to a change could not be read:", error);
            },
        },
        { signal: end.signal, tables: ["ps_crud", "upload_notices"] },
    );
}
