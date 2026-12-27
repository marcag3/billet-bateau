import type { CommonPowerSyncDatabase } from "@powersync/common";
import { computed } from "vue";
import {
    outboxCommitError,
    outboxPendingCount,
    powerSyncDbRef,
} from "./powersync-runtime-state";
import { isBenignUploadFailureForSyncHealth } from "./sync-health";
import { syncHealthSnapshot } from "./sync-health-state";

/**
 * @param uploadError
 */
export function formatPowerSyncUploadError(uploadError: unknown): string {
    if (uploadError == null || uploadError === "") {
        return "";
    }

    if (typeof uploadError === "string") {
        return uploadError;
    }

    if (uploadError instanceof Error) {
        return uploadError.message || uploadError.name || "";
    }

    if (typeof uploadError === "object") {
        const errObj = uploadError as Record<string, unknown>;
        const name = typeof errObj.name === "string" ? errObj.name : "";
        const message =
            typeof errObj.message === "string" ? errObj.message : "";
        if (message.length > 0) {
            return name.length > 0 && !message.includes(name)
                ? `${name}: ${message}`
                : message;
        }
        if (name.length > 0) {
            return name;
        }
        try {
            return JSON.stringify(uploadError);
        } catch {
            return "";
        }
    }

    return String(uploadError);
}

/**
 * @param uploadError
 * @param formattedMessage
 */
export function isBenignPowerSyncUploadFailure(
    uploadError: unknown,
    formattedMessage: string,
): boolean {
    if (uploadError == null || uploadError === "") {
        return true;
    }

    const snapshot = syncHealthSnapshot.value;

    return isBenignUploadFailureForSyncHealth(formattedMessage, {
        browserOnline: snapshot.browserOnline,
        connectingSinceMs: snapshot.connectingSinceMs,
        troubleSinceMs: snapshot.troubleSinceMs,
        nowMs: Date.now(),
    });
}

/**
 * @param uploadError
 * @param formattedMessage
 */
export function resolveOutboxCommitError(
    uploadError: unknown,
    formattedMessage: string,
): string {
    if (
        isBenignPowerSyncUploadFailure(uploadError, formattedMessage) ||
        formattedMessage.length === 0
    ) {
        return "";
    }

    return formattedMessage;
}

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

export function useAppPowerSyncOutbox() {
    return {
        outboxPendingCount,
        outboxCommitError,
        hasOutboxCommitError: computed(
            () => outboxCommitError.value.length > 0,
        ),
        dismissOutboxCommitError: () => {
            outboxCommitError.value = "";
        },
        hasPendingOutboxWrites: computed(() => outboxPendingCount.value > 0),
    };
}
