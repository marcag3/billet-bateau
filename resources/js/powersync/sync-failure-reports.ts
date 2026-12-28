import { watch } from "vue";
import { powerSyncDbRef } from "./powersync-runtime-state";
import { reportPowerSyncError } from "./sentry-report";
import type { SyncError, SyncErrorCause } from "./sync-error";
import type { SyncState } from "./sync-health";
import { syncFacts, syncState } from "./sync-health-state";

/** Nothing to fix in the app: a token that ran out, a session that ended, a deploy. */
const EXPECTED_DOWNLOAD_CAUSES: readonly SyncErrorCause[] = [
    "token",
    "session",
    "gateway",
];

function findDownloadFailure(state: SyncState): SyncError | null {
    const { downloadError } = syncFacts.value;
    const isFailure =
        state.kind === "online" &&
        state.reception === "failing" &&
        downloadError !== null &&
        !EXPECTED_DOWNLOAD_CAUSES.includes(downloadError.cause);

    return isFailure ? downloadError : null;
}

function findUploadFailure(state: SyncState): SyncError | null {
    const isFailure =
        state.kind === "online" &&
        (state.sending.kind === "failing" || state.sending.kind === "blocked");

    return isFailure ? syncFacts.value.uploadError : null;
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
        { title: "Sync download failed", find: findDownloadFailure },
        { title: "Sync upload failed", find: findUploadFailure },
    ];

    for (const { title, find } of reports) {
        const stop = watch(
            () => find(syncState.value),
            (failure, previous) => {
                if (failure !== null && previous == null) {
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
