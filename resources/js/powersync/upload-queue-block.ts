import type { CommonPowerSyncDatabase } from "@powersync/common";
import { shallowRef } from "vue";
import { JsonRequestError } from "../services/http.client";

const BLOCK_ID = "current";

/** The session or its CSRF token expired: the app already asks staff to sign in again. */
const SESSION_STATUSES = [401, 419];

export type UploadQueueBlock = {
    since: string;
    /** False when the last attempt did not reach the server: the device is offline, not blocked. */
    serverAnswered: boolean;
};

export const uploadQueueBlock = shallowRef<UploadQueueBlock | null>(null);

/**
 * Remembers since when the server fails on the first writes of the queue, across reloads and
 * network losses. Never throws: the upload error itself is what PowerSync must see.
 *
 * @param db
 * @param error
 */
export async function recordUploadFailure(
    db: CommonPowerSyncDatabase,
    error: unknown,
): Promise<void> {
    const isServerFailure =
        error instanceof JsonRequestError &&
        !SESSION_STATUSES.includes(error.status);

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
