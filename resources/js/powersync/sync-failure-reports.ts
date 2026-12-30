import { watch } from "vue";
import { powerSyncDbRef } from "./powersync-runtime-state";
import { reportPowerSyncError } from "./sentry-report";
import type { SyncError, SyncErrorCause } from "./sync-error";
import { hasLasted, SYNC_ERROR_GRACE_MS, type SyncState } from "./sync-health";
import { syncFacts, syncState } from "./sync-health-state";

/**
 * Nothing to fix in the app: a token that ran out, a session that ended, a deploy. Even when the server stays down
 * behind its proxy: staff see it, and a report from every device would tell nothing more.
 */
const EXPECTED_CAUSES: readonly SyncErrorCause[] = [
    "token",
    "session",
    "gateway",
];

function findDownloadFailure(state: SyncState): SyncError | null {
    const { downloadError, onlySyncDownSinceMs } = syncFacts.value;
    const isFailure =
        state.kind === "online" &&
        state.reception === "failing" &&
        downloadError !== null &&
        !EXPECTED_CAUSES.includes(downloadError.cause) &&
        // The browser words a sync service behind its proxy like a cut: only the app server tells a deploy apart.
        (downloadError.cause !== "network" || hasLasted(onlySyncDownSinceMs, SYNC_ERROR_GRACE_MS, Date.now()));

    return isFailure ? downloadError : null;
}

function findUploadFailure(state: SyncState): SyncError | null {
    const { uploadError } = syncFacts.value;
    const isFailure =
        state.kind === "online" &&
        (state.sending.kind === "failing" || state.sending.kind === "blocked") &&
        uploadError !== null &&
        !EXPECTED_CAUSES.includes(uploadError.cause);

    return isFailure ? uploadError : null;
}

function describeContext(): Record<string, unknown> {
    const facts = syncFacts.value;
    const db = powerSyncDbRef.value as { sdkVersion?: string } | null;

    return {
        connected: facts.isConnected,
        connecting: facts.isConnecting,
        hasSynced: facts.hasSynced,
        lastSyncedAt: facts.lastSyncedAt?.toISOString(),
        uploading: facts.isUploading,
        downloading: facts.isDownloading,
        serverAnswers: facts.serverAnswers,
        sdkVersion: db?.sdkVersion ?? "unknown",
    };
}

/**
 * Reports to Sentry what the app shows as a failure, once each time that it begins.
 *
 * @param signal stops watching
 */
export function watchSyncFailures(signal: AbortSignal): void {
    const reports = [
        {
            title: "Sync download failed",
            find: findDownloadFailure,
            isOver: () => true,
        },
        {
            title: "Sync upload failed",
            find: findUploadFailure,
            // The answer of a proxy or a cut, between two failures, does not end the trouble.
            isOver: () => syncFacts.value.failedTries === null,
        },
    ];

    for (const { title, find, isOver } of reports) {
        let isReported = false;
        const stop = watch(
            () => find(syncState.value) ?? (isOver() ? null : "ongoing"),
            (failure) => {
                if (failure === null) {
                    isReported = false;
                } else if (failure !== "ongoing" && !isReported) {
                    isReported = true;
                    reportPowerSyncError(title, failure.original, {
                        ...describeContext(),
                        error: failure.message,
                    });
                }
            },
            { immediate: true, flush: "sync" },
        );
        signal.addEventListener("abort", stop);
    }
}
