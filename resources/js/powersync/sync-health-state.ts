import type { SyncStatus } from "@powersync/common";
import { computed, shallowRef, watch } from "vue";
import { useAuthStore } from "../store/auth.store";
import {
    hasBootstrappedCollection,
    hasUnreadableRows,
    outboxPendingCount,
    persistenceUnavailable,
} from "./powersync-runtime-state";
import { readSyncError, type SyncError } from "./sync-error";
import {
    describeSync,
    judgeSync,
    needsServerAnswer,
    STUCK_CHANGES_MS,
    SYNC_ERROR_GRACE_MS,
    type SyncFacts,
} from "./sync-health";
import { isSendingHere, uploadQueueBlock } from "./upload-queue-block";
import { isUserScopePrioritySynced } from "./user-scope-sync-status";

/** What PowerSync, the browser and the app server say. The rest of `SyncFacts` has its own source. */
type ReportedFacts = Omit<
    SyncFacts,
    | "hasStarted"
    | "hasStartFailed"
    | "isSessionExpired"
    | "queueBlockedSince"
    | "failedTries"
>;

function readBrowserOnline(): boolean {
    return typeof navigator === "undefined" || navigator.onLine;
}

function createReportedFacts(): ReportedFacts {
    return {
        isBrowserOnline: readBrowserOnline(),
        isConnected: false,
        isConnecting: false,
        isUploading: false,
        isDownloading: false,
        hasSynced: false,
        hasUserScopeSynced: false,
        lastSyncedAt: undefined,
        downloadError: null,
        uploadError: null,
        waitingSinceMs: null,
        troubleSinceMs: null,
        downloadFaultSinceMs: null,
        serverAnswers: null,
        onlySyncDownSinceMs: null,
    };
}

const reportedFacts = shallowRef<ReportedFacts>(createReportedFacts());

function completeFacts(reported: ReportedFacts): SyncFacts {
    return {
        ...reported,
        hasStarted: hasBootstrappedCollection.value,
        hasStartFailed:
            persistenceUnavailable.value || hasUnreadableRows.value,
        isSessionExpired: useAuthStore().requiresReauthentication,
        queueBlockedSince:
            uploadQueueBlock.value?.serverAnswered === true
                ? uploadQueueBlock.value.since
                : null,
        failedTries: uploadQueueBlock.value?.failedTries ?? null,
    };
}

/** For the technical details, and for what watches the exchange. The screens read `syncState`. */
export const syncFacts = computed(() => ({
    ...completeFacts(reportedFacts.value),
    isUploading: reportedFacts.value.isUploading || isSendingHere.value,
}));

/** Judged once for the whole tab. Time alone changes it too: `recordSyncFacts()` runs again at each deadline. */
export const syncState = computed(() => judgeSync(syncFacts.value, Date.now()));

/** What the header, the menu, the notices and the banner show. */
export const syncView = computed(() => describeSync(syncState.value));

/** Why PowerSync gave up connecting, which its status never tells: without this, the next status would forget it. */
let connectionFailure: SyncError | null = null;

let isTrackingBrowserOnline = false;
let deadlineTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleNextDeadline(nowMs: number): void {
    clearTimeout(deadlineTimer);

    const { troubleSinceMs, downloadFaultSinceMs, waitingSinceMs } =
        reportedFacts.value;
    const deadlines = [
        [troubleSinceMs, SYNC_ERROR_GRACE_MS],
        [troubleSinceMs, STUCK_CHANGES_MS],
        [downloadFaultSinceMs, SYNC_ERROR_GRACE_MS],
        [waitingSinceMs, SYNC_ERROR_GRACE_MS],
    ].flatMap(([sinceMs, durationMs]) =>
        sinceMs != null && durationMs != null && sinceMs + durationMs > nowMs
            ? [sinceMs + durationMs]
            : [],
    );

    if (deadlines.length > 0) {
        deadlineTimer = setTimeout(
            () => recordSyncFacts(),
            Math.min(...deadlines) - nowMs,
        );
    }
}

/** When this began: now, unless it already lasted. */
function since(
    isTrue: boolean,
    previousMs: number | null,
    nowMs: number,
): number | null {
    return isTrue ? (previousMs ?? nowMs) : null;
}

/** An answer counts until the exchange works again, or the stream opens: it is then older than the stream. */
function keepServerAnswer(facts: SyncFacts): SyncFacts["serverAnswers"] {
    const hasJustConnected =
        facts.isConnected && !reportedFacts.value.isConnected;

    return needsServerAnswer(facts) && !hasJustConnected
        ? facts.serverAnswers
        : null;
}

/** Apart from the trouble: after a long cut, the first answer is often that the token expired. */
function hasDownloadFault(facts: SyncFacts): boolean {
    const isCut =
        facts.downloadError === null || facts.downloadError.cause === "network";
    const isSyncServiceDown =
        !facts.isConnected && Boolean(facts.serverAnswers);

    return (
        facts.isBrowserOnline &&
        facts.serverAnswers !== false &&
        (!isCut || isSyncServiceDown)
    );
}

function hasTrouble(facts: SyncFacts): boolean {
    return (
        facts.hasStarted &&
        facts.isBrowserOnline &&
        (!facts.isConnected ||
            facts.downloadError !== null ||
            facts.uploadError !== null)
    );
}

/** Every new fact goes through here, which records since when it lasts. */
export function recordSyncFacts(
    partial: Partial<ReportedFacts> = {},
    nowMs: number = Date.now(),
): void {
    const facts = completeFacts({
        ...reportedFacts.value,
        isBrowserOnline: readBrowserOnline(),
        ...partial,
    });
    facts.waitingSinceMs = since(
        outboxPendingCount.value > 0,
        facts.waitingSinceMs,
        nowMs,
    );
    facts.serverAnswers = keepServerAnswer(facts);

    reportedFacts.value = {
        ...facts,
        troubleSinceMs: since(hasTrouble(facts), facts.troubleSinceMs, nowMs),
        downloadFaultSinceMs: since(
            hasDownloadFault(facts),
            facts.downloadFaultSinceMs,
            nowMs,
        ),
        onlySyncDownSinceMs: since(
            !facts.isConnected && facts.serverAnswers === true,
            facts.onlySyncDownSinceMs,
            nowMs,
        ),
    };
    scheduleNextDeadline(nowMs);
}

watch([outboxPendingCount, hasBootstrappedCollection], () => recordSyncFacts(), {
    flush: "sync",
});

export function resetSyncFacts(): void {
    clearTimeout(deadlineTimer);
    connectionFailure = null;
    reportedFacts.value = createReportedFacts();
}

/** Lasts until PowerSync connects, or tries to by itself. */
export function recordConnectionFailure(error: unknown): void {
    connectionFailure = readSyncError(error);
    recordSyncFacts({ downloadError: connectionFailure });
}

/** Whether nothing tries to connect any more. */
export function hasConnectionFailed(): boolean {
    return connectionFailure !== null;
}

export function recordSyncStatus(
    status: SyncStatus,
    nowMs: number = Date.now(),
): void {
    if (status.connected === true || status.connecting === true) {
        connectionFailure = null;
    }

    recordSyncFacts(
        {
            isConnected: status.connected === true,
            isConnecting: status.connecting === true,
            isUploading: status.uploading === true,
            isDownloading: status.downloading === true,
            hasSynced: status.hasSynced === true,
            hasUserScopeSynced: isUserScopePrioritySynced(status),
            lastSyncedAt: status.lastSyncedAt,
            downloadError: readSyncError(status.downloadError) ?? connectionFailure,
            uploadError: readSyncError(status.uploadError),
        },
        nowMs,
    );
}

export function trackBrowserOnline(): void {
    if (isTrackingBrowserOnline || typeof window === "undefined") {
        return;
    }

    isTrackingBrowserOnline = true;
    window.addEventListener("online", () => recordSyncFacts());
    window.addEventListener("offline", () => recordSyncFacts());
}
