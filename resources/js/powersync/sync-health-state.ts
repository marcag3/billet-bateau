import type { SyncStatus } from "@powersync/common";
import { shallowRef } from "vue";
import {
    errorMessage,
    hasBootstrappedCollection,
    persistenceUnavailable,
} from "./powersync-runtime-state";
import { isUserScopePrioritySynced } from "./user-scope-sync-status";
import {
    formatSyncErrorMessage,
    isBenignNetworkErrorMessage,
    isServerAnswerInDoubt,
    STUCK_CHANGES_MS,
    SYNC_CONNECTING_GRACE_MS,
    SYNC_ERROR_GRACE_MS,
    type SyncHealthSnapshot,
} from "./sync-health";

function readBrowserOnline(): boolean {
    if (typeof navigator === "undefined") {
        return true;
    }

    return navigator.onLine;
}

function createDefaultSnapshot(): SyncHealthSnapshot {
    return {
        hasBootstrapped: false,
        persistenceUnavailable: false,
        bootstrapError: "",
        browserOnline: readBrowserOnline(),
        connected: false,
        connecting: false,
        uploading: false,
        downloading: false,
        hasSynced: false,
        lastSyncedAt: undefined,
        downloadError: "",
        uploadError: "",
        userScopeHasSynced: false,
        connectingSinceMs: null,
        troubleSinceMs: null,
        downloadFaultSinceMs: null,
        serverAnswers: null,
    };
}

export const syncHealthSnapshot = shallowRef<SyncHealthSnapshot>(
    createDefaultSnapshot(),
);

let connectingSinceMs: number | null = null;
let browserOnlineTrackingStarted = false;
let deadlineTimer: ReturnType<typeof setTimeout> | null = null;

function clearDeadlineTimer(): void {
    if (deadlineTimer != null) {
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
    }
}

function expireConnectingGraceIfElapsed(nowMs: number = Date.now()): void {
    if (
        connectingSinceMs != null &&
        nowMs - connectingSinceMs >= SYNC_CONNECTING_GRACE_MS
    ) {
        connectingSinceMs = null;
    }
}

/** What staff see also changes with time alone: publishes again when the next delay is over. */
function scheduleNextDeadline(nowMs: number): void {
    clearDeadlineTimer();

    const { troubleSinceMs, downloadFaultSinceMs } = syncHealthSnapshot.value;
    const deadlines = [
        ...(connectingSinceMs != null
            ? [connectingSinceMs + SYNC_CONNECTING_GRACE_MS]
            : []),
        ...(troubleSinceMs != null
            ? [
                  troubleSinceMs + SYNC_ERROR_GRACE_MS,
                  troubleSinceMs + STUCK_CHANGES_MS,
              ]
            : []),
        ...(downloadFaultSinceMs != null
            ? [downloadFaultSinceMs + SYNC_ERROR_GRACE_MS]
            : []),
    ].filter((deadline) => deadline > nowMs);

    if (deadlines.length === 0) {
        return;
    }

    deadlineTimer = setTimeout(() => {
        deadlineTimer = null;
        expireConnectingGraceIfElapsed();
        publishSyncHealthSnapshot({ connectingSinceMs });
    }, Math.min(...deadlines) - nowMs);
}

function resolveTroubleSince(
    snapshot: SyncHealthSnapshot,
    nowMs: number,
): number | null {
    const hasTrouble =
        snapshot.hasBootstrapped &&
        snapshot.browserOnline &&
        (!snapshot.connected ||
            snapshot.downloadError.length > 0 ||
            snapshot.uploadError.length > 0);

    return hasTrouble ? (snapshot.troubleSinceMs ?? nowMs) : null;
}

/** An answer counts until the exchange works again, or the stream opens: it is then older than the stream. */
function resolveServerAnswers(snapshot: SyncHealthSnapshot): boolean | null {
    const hasJustConnected =
        snapshot.connected && !syncHealthSnapshot.value.connected;

    return isServerAnswerInDoubt(snapshot) && !hasJustConnected
        ? snapshot.serverAnswers
        : null;
}

/** Apart from the trouble: after a long cut, the first answer is often that the token expired. */
function resolveDownloadFaultSince(
    snapshot: SyncHealthSnapshot,
    nowMs: number,
): number | null {
    const isCut =
        snapshot.downloadError.length === 0 ||
        isBenignNetworkErrorMessage(snapshot.downloadError);
    const isSyncServiceDown =
        !snapshot.connected && snapshot.serverAnswers === true;
    const hasFault = snapshot.browserOnline && (!isCut || isSyncServiceDown);

    return hasFault ? (snapshot.downloadFaultSinceMs ?? nowMs) : null;
}

function resolveHasSynced(status: SyncStatus): boolean {
    return status.hasSynced === true;
}

function mergeBootstrapSnapshot(
    partial: Partial<SyncHealthSnapshot>,
): SyncHealthSnapshot {
    return {
        ...syncHealthSnapshot.value,
        hasBootstrapped: hasBootstrappedCollection.value,
        persistenceUnavailable: persistenceUnavailable.value,
        bootstrapError: errorMessage.value,
        browserOnline: readBrowserOnline(),
        ...partial,
    };
}

export function publishSyncHealthSnapshot(
    partial: Partial<SyncHealthSnapshot> = {},
    nowMs: number = Date.now(),
): void {
    const merged = mergeBootstrapSnapshot(partial);
    const snapshot = {
        ...merged,
        serverAnswers: resolveServerAnswers(merged),
    };
    syncHealthSnapshot.value = {
        ...snapshot,
        troubleSinceMs: resolveTroubleSince(snapshot, nowMs),
        downloadFaultSinceMs: resolveDownloadFaultSince(snapshot, nowMs),
    };
    scheduleNextDeadline(nowMs);
}

export function resetSyncHealthSnapshot(): void {
    clearDeadlineTimer();
    connectingSinceMs = null;
    syncHealthSnapshot.value = createDefaultSnapshot();
}

export function markSyncHealthUnavailable(message: string): void {
    connectingSinceMs = null;
    publishSyncHealthSnapshot({
        bootstrapError: message,
        connected: false,
        connecting: false,
        connectingSinceMs: null,
    });
}

/**
 * @param status
 * @param nowMs
 */
export function applySyncHealthFromStatus(
    status: SyncStatus,
    nowMs: number = Date.now(),
): void {
    const connecting = status.connecting === true;

    if (connecting && connectingSinceMs == null) {
        connectingSinceMs = nowMs;
    }

    if (!connecting && status.connected === true) {
        connectingSinceMs = null;
    }

    expireConnectingGraceIfElapsed(nowMs);

    publishSyncHealthSnapshot({
        connected: status.connected === true,
        connecting,
        uploading: status.uploading === true,
        downloading: status.downloading === true,
        hasSynced: resolveHasSynced(status),
        lastSyncedAt: status.lastSyncedAt,
        downloadError: formatSyncErrorMessage(
            status.downloadError,
        ),
        uploadError: formatSyncErrorMessage(
            status.uploadError,
        ),
        userScopeHasSynced: isUserScopePrioritySynced(status),
        connectingSinceMs,
    }, nowMs);
}

export function trackBrowserOnlineForSyncHealth(): void {
    if (browserOnlineTrackingStarted || typeof window === "undefined") {
        return;
    }

    browserOnlineTrackingStarted = true;

    const refresh = (): void => {
        publishSyncHealthSnapshot({
            browserOnline: readBrowserOnline(),
        });
    };

    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
}
