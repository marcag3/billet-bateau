import type { CommonPowerSyncDatabase } from "@powersync/common";
import { shallowRef } from "vue";
import { JsonRequestError } from "../services/http.client";
import { findAppServerErrorCause } from "./sync-error";

const BLOCK_ID = "current";

export type UploadQueueBlock = {
    since: string;
    /**
     * False when the network or the session stopped the last attempt: the device is offline or signed out, not
     * blocked.
     */
    serverAnswered: boolean;
};

export const uploadQueueBlock = shallowRef<UploadQueueBlock | null>(null);

/**
 * Remembers since when the server fails on the first writes of the queue, across reloads and
 * network losses. Never throws: the upload error itself is what PowerSync must see.
 *
 * When only the proxy answers, as during a deploy, or the page of a Wi-Fi, nothing changes: the server said nothing
 * new about the queue.
 *
 * @param db
 * @param error
 */
export async function recordUploadFailure(
    db: CommonPowerSyncDatabase,
    error: unknown,
): Promise<void> {
    const cause = findAppServerErrorCause(error);
    if (cause === "gateway") {
        return;
    }

    const isServerFailure =
        error instanceof JsonRequestError && cause === "other";

    try {
        await db.writeTransaction(async (tx) => {
            const block = await tx.getOptional(
                "SELECT id FROM upload_blocks WHERE id = ?",
                [BLOCK_ID],
            );

            if (block !== null) {
                await tx.execute(
                    "UPDATE upload_blocks SET server_answered = ? WHERE id = ?",
                    [isServerFailure ? 1 : 0, BLOCK_ID],
                );
            } else if (isServerFailure) {
                await tx.execute(
                    "INSERT INTO upload_blocks (id, since, server_answered) VALUES (?, ?, 1)",
                    [BLOCK_ID, new Date().toISOString()],
                );
            }
        });
    } catch (storageError) {
        console.error("Upload failure could not be recorded:", storageError);
    }
}

export async function clearUploadBlock(
    db: CommonPowerSyncDatabase,
): Promise<void> {
    await db.execute("DELETE FROM upload_blocks");
}

/**
 * @param db
 * @param signal stops following the table
 */
export function watchUploadQueueBlock(
    db: CommonPowerSyncDatabase,
    signal: AbortSignal,
): void {
    signal.addEventListener("abort", () => {
        uploadQueueBlock.value = null;
    });

    db.watch(
        "SELECT since, server_answered FROM upload_blocks LIMIT 1",
        [],
        {
            onResult: (result) => {
                if (signal.aborted) {
                    return;
                }

                const row = result.array[0];
                uploadQueueBlock.value =
                    row === undefined
                        ? null
                        : {
                              since: String(row.since),
                              serverAnswered: Number(row.server_answered) === 1,
                          };
            },
            onError: (error) => {
                console.error("Upload block could not be read:", error);
            },
        },
        { signal },
    );
}
