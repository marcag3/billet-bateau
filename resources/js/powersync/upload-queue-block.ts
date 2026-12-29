import type { CommonPowerSyncDatabase } from "@powersync/common";
import { shallowRef } from "vue";
import {
    InterceptedAnswerError,
    JsonRequestError,
} from "../services/http.client";
import { findAppServerErrorCause } from "./sync-error";
import { hasFailedForLong, type FailedTries } from "./sync-health";

const BLOCK_ID = "current";

/** No two tries are so far apart, even with a long time to send: the phone slept, or had no network. */
const MAX_TRY_GAP_MS = 3 * 60_000;

export type UploadQueueBlock = {
    /** Since when the server fails on the first writes of the queue, or null when it does not. */
    since: string | null;
    /**
     * False when the network or the session stopped the last attempt: the device is offline or signed out, not
     * blocked.
     */
    serverAnswered: boolean;
    failedTries: FailedTries | null;
};

type UploadBlockRow = {
    since: string | null;
    server_answered: number;
    failed_tries: string | null;
};

export const uploadQueueBlock = shallowRef<UploadQueueBlock | null>(null);

/** Whether this tab is sending. The tab that syncs may put its own status over the one of this tab, as on a phone. */
export const isSendingHere = shallowRef(false);

function readBlock(row: UploadBlockRow): UploadQueueBlock {
    return {
        since: row.since,
        serverAnswered: Number(row.server_answered) === 1,
        failedTries: JSON.parse(row.failed_tries ?? "null") as FailedTries | null,
    };
}

/** A long time without any try starts them again, unless staff were already told. */
function addFailedTry(
    known: FailedTries | null,
    isFault: boolean,
    nowMs: number,
): FailedTries {
    const goesOn =
        known !== null &&
        (hasFailedForLong(known) || nowMs - known.lastMs < MAX_TRY_GAP_MS);
    const { firstMs, firstFaultMs } = goesOn
        ? known
        : { firstMs: nowMs, firstFaultMs: null };

    return {
        firstMs,
        firstFaultMs: firstFaultMs ?? (isFault ? nowMs : null),
        lastMs: nowMs,
    };
}

/**
 * Remembers a try to send that failed, across reloads and for every tab. Never throws: the upload error itself is what
 * PowerSync must see.
 *
 * When only the proxy answers, as during a deploy, or the page of a Wi-Fi, a blocked queue stays as it is: the server
 * said nothing new about it.
 *
 * @param db
 * @param error
 * @param isExplained whether staff already know why, from the network or the session: the try then proves nothing
 */
export async function recordUploadFailure(
    db: CommonPowerSyncDatabase,
    error: unknown,
    isExplained: boolean,
): Promise<void> {
    const cause = findAppServerErrorCause(error);
    const isServerFailure =
        error instanceof JsonRequestError && cause === "other";
    const isStopped = cause === "network" || cause === "session";
    const isFault =
        cause !== "network" && !(error instanceof InterceptedAnswerError);

    try {
        // Shown before PowerSync says that the try is over: the table tells it a moment later.
        uploadQueueBlock.value = await db.writeTransaction(async (tx) => {
            const row = await tx.getOptional<UploadBlockRow>(
                "SELECT * FROM upload_blocks WHERE id = ?",
                [BLOCK_ID],
            );
            const known = row === null ? null : readBlock(row);
            const nowMs = Date.now();
            const block: UploadQueueBlock = {
                since:
                    known?.since ??
                    (isServerFailure ? new Date(nowMs).toISOString() : null),
                serverAnswered:
                    isServerFailure ||
                    (!isStopped && known?.serverAnswered === true),
                failedTries: isExplained
                    ? (known?.failedTries ?? null)
                    : addFailedTry(known?.failedTries ?? null, isFault, nowMs),
            };

            await tx.execute("DELETE FROM upload_blocks");
            await tx.execute(
                "INSERT INTO upload_blocks (id, since, server_answered, failed_tries) VALUES (?, ?, ?, ?)",
                [
                    BLOCK_ID,
                    block.since,
                    block.serverAnswered ? 1 : 0,
                    JSON.stringify(block.failedTries),
                ],
            );

            return block;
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
        "SELECT * FROM upload_blocks LIMIT 1",
        [],
        {
            onResult: (result) => {
                if (signal.aborted) {
                    return;
                }

                const row = result.array[0] as UploadBlockRow | undefined;
                uploadQueueBlock.value = row === undefined ? null : readBlock(row);
            },
            onError: (error) => {
                console.error("Upload block could not be read:", error);
            },
        },
        { signal },
    );
}
