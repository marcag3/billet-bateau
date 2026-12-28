import type { CommonPowerSyncDatabase } from "@powersync/common";
import { outboxPendingCount, powerSyncDbRef } from "./powersync-runtime-state";

/** A burst of writes counts the queue once per interval, not once per row. */
const COUNT_INTERVAL_MS = 100;

/**
 * Keeps `outboxPendingCount` right, whoever writes or sends: this tab, another one, or PowerSync.
 *
 * @param db
 * @param signal stops following the queue
 */
export function watchOutbox(
    db: CommonPowerSyncDatabase,
    signal: AbortSignal,
): void {
    signal.addEventListener("abort", () => {
        outboxPendingCount.value = 0;
    });

    db.watch(
        "SELECT count(*) AS count FROM ps_crud",
        [],
        {
            onResult: (result) => {
                if (!signal.aborted) {
                    outboxPendingCount.value = Number(
                        result.array[0]?.count ?? 0,
                    );
                }
            },
            onError: (error) => {
                console.error("The upload queue could not be counted:", error);
            },
        },
        { signal, tables: ["ps_crud"], throttleMs: COUNT_INTERVAL_MS },
    );
}

/** The exact count, for a decision that could lose writes: `outboxPendingCount` follows a moment later. */
export async function countOutboxWrites(): Promise<number> {
    const stats = await powerSyncDbRef.value?.getUploadQueueStats();

    return stats?.count ?? 0;
}

/** The part of PowerSync that sends the queue. It is not in its public types. */
type UploadTrigger = {
    syncStreamImplementation: { triggerCrudUpload: () => void } | null;
};

/**
 * Asks PowerSync to send the queue now. Its own lock, shared by the tabs, keeps it from being sent twice at once.
 *
 * @param db
 */
export function requestUpload(db: CommonPowerSyncDatabase): void {
    (db as unknown as UploadTrigger).syncStreamImplementation?.triggerCrudUpload();
}
