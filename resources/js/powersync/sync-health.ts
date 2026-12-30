import type { SyncError } from "./sync-error";

/** PowerSync tries again after 5 seconds: an error that outlives two attempts is not a short cut. */
export const SYNC_ERROR_GRACE_MS = 15_000;

/** Past this, staff should know that their changes do not leave, even if only the network is missing. */
export const STUCK_CHANGES_MS = 5 * 60_000;

/** The tries to send that failed one after the other since something last left, by the time each one ended. */
export type FailedTries = {
    firstMs: number;
    /** The first one that failed for another reason than the network: it needs less time to be a failure. */
    firstFaultMs: number | null;
    lastMs: number;
};

/** What is known, before any judgement: only `judgeSync()` draws conclusions from it. */
export type SyncFacts = {
    /** The start is over: the exchange with the server should work from now on. */
    hasStarted: boolean;
    /** The local data could not be opened. */
    hasStartFailed: boolean;
    isSessionExpired: boolean;
    isBrowserOnline: boolean;
    isConnected: boolean;
    isConnecting: boolean;
    isUploading: boolean;
    isDownloading: boolean;
    hasSynced: boolean;
    hasUserScopeSynced: boolean;
    lastSyncedAt: Date | undefined;
    downloadError: SyncError | null;
    uploadError: SyncError | null;
    /** Since when changes wait on this device without a break. */
    waitingSinceMs: number | null;
    /** Since when the app server answers without saving the changes: an ISO date. It outlives a reload. */
    queueBlockedSince: string | null;
    /** Since when the exchange with the server fails without a break, while the browser is online. */
    troubleSinceMs: number | null;
    /** Since when the download fails for another reason than the network. */
    downloadFaultSinceMs: number | null;
    /** Kept in the local database, for every tab and across reloads. */
    failedTries: FailedTries | null;
    /**
     * Whether the app server answers, or null while nobody asked. `gateway` when only its proxy does, as during a deploy:
     * the network is there all the same. See `watchServerAnswer()`.
     */
    serverAnswers: boolean | "gateway" | null;
    /** Since when the app server answers without the sync service: both are down during a deploy. */
    onlySyncDownSinceMs: number | null;
};

/** What the sync service sends. */
export type SyncReception =
    /** Nothing yet, and nothing wrong for long enough to tell. */
    | "connecting"
    | "receiving"
    | "up_to_date"
    /** The network is there, but the data do not come. */
    | "failing";

/** What leaves for the app server. */
export type SyncSending =
    | { kind: "nothing" }
    /** Now, or again in a moment after a try that failed. */
    | { kind: "sending" }
    | { kind: "waiting" }
    | { kind: "failing" }
    /** The server answers, but does not save the changes. */
    | { kind: "blocked"; since: string };

/**
 * The one state of the sync. What stops the reception and the sending together comes first, so that they can only
 * differ when both could work: they go to two services, which fail apart.
 */
export type SyncState = {
    /** What needs the server would fail now. */
    isNetworkMissing: boolean;
} & (
    | { kind: "session_expired"; hasWaitingChanges: boolean }
    | { kind: "unavailable" }
    | {
          kind: "offline";
          hasWaitingChanges: boolean;
          /** Since when the changes wait, once it is long enough to tell. */
          stuckSinceMs: number | null;
      }
    | {
          kind: "online";
          hasSynced: boolean;
          reception: SyncReception;
          sending: SyncSending;
      }
);

export function hasLasted(
    sinceMs: number | null,
    durationMs: number,
    nowMs: number,
): boolean {
    return sinceMs != null && nowMs - sinceMs >= durationMs;
}

/** Whether each error of the exchange, if any, is a cut. */
function hasOnlyNetworkErrors(facts: SyncFacts): boolean {
    return [facts.downloadError, facts.uploadError].every(
        (error) => error === null || error.cause === "network",
    );
}

/**
 * Whether to ask the app server if it answers: the exchange is cut, and its errors cannot tell why. The network may be
 * missing, only the sync service may be down, or the page of a Wi-Fi may answer in their place.
 */
export function needsServerAnswer(facts: SyncFacts): boolean {
    const isReceptionCut =
        !facts.isConnected &&
        (facts.isConnecting ||
            facts.downloadError !== null ||
            facts.waitingSinceMs !== null);
    const isUploadCut =
        facts.uploadError?.cause === "network" ||
        facts.uploadError?.cause === "gateway";

    return facts.isBrowserOnline && (isReceptionCut || isUploadCut);
}

/** The browser may believe that it is online: a Wi-Fi without Internet, or a network that never answers. */
function isNetworkMissing(facts: SyncFacts, nowMs: number): boolean {
    if (!facts.isBrowserOnline || facts.serverAnswers === false) {
        return true;
    }

    return (
        // Connected again: PowerSync reports the last cut until the first data arrive.
        !facts.isConnected &&
        facts.serverAnswers === null &&
        facts.downloadFaultSinceMs == null &&
        hasOnlyNetworkErrors(facts) &&
        hasLasted(facts.troubleSinceMs, SYNC_ERROR_GRACE_MS, nowMs)
    );
}

function judgeReception(facts: SyncFacts, nowMs: number): SyncReception {
    if (hasLasted(facts.downloadFaultSinceMs, SYNC_ERROR_GRACE_MS, nowMs)) {
        return "failing";
    }
    if (!facts.hasStarted || !facts.isConnected) {
        return "connecting";
    }
    if (facts.isDownloading) {
        return "receiving";
    }

    // PowerSync keeps an error until the first data arrive.
    return facts.downloadError === null ? "up_to_date" : "connecting";
}

/** Whether nothing leaves, whatever the errors. From one failure to another: a slow try may still succeed. */
export function hasFailedForLong({
    firstMs,
    firstFaultMs,
    lastMs,
}: FailedTries): boolean {
    return (
        hasLasted(firstMs, STUCK_CHANGES_MS, lastMs) ||
        hasLasted(firstFaultMs, SYNC_ERROR_GRACE_MS, lastMs)
    );
}

function isSendingFailing(facts: SyncFacts, nowMs: number): boolean {
    const isOther = facts.uploadError?.cause === "other";
    // The app server itself refused the changes. Anything else may pass: a deploy, a session that comes back, a
    // tab that has just closed, or what PowerSync also reports here after an upload that succeeded.
    const isRefusal = isOther && facts.uploadError?.isFromAppServer === true;
    // PowerSync itself cannot read the queue: it then never tries.
    const isPowerSyncFailing =
        isOther &&
        hasLasted(facts.troubleSinceMs, SYNC_ERROR_GRACE_MS, nowMs) &&
        hasLasted(facts.waitingSinceMs, SYNC_ERROR_GRACE_MS, nowMs);

    return (
        isRefusal ||
        isPowerSyncFailing ||
        (facts.failedTries !== null && hasFailedForLong(facts.failedTries))
    );
}

/** Whether the app is between two tries, although something shows that the network is there. */
function isTryingAgain(facts: SyncFacts): boolean {
    return (
        facts.failedTries !== null &&
        (facts.isConnected || Boolean(facts.serverAnswers))
    );
}

function judgeSending(facts: SyncFacts, nowMs: number): SyncSending {
    if (facts.waitingSinceMs != null) {
        if (facts.queueBlockedSince !== null) {
            return { kind: "blocked", since: facts.queueBlockedSince };
        }
        if (isSendingFailing(facts, nowMs)) {
            return { kind: "failing" };
        }
    }
    if (facts.isUploading) {
        return { kind: "sending" };
    }
    if (facts.waitingSinceMs == null) {
        return { kind: "nothing" };
    }

    return { kind: isTryingAgain(facts) ? "sending" : "waiting" };
}

/** The only judge of the sync: what the app shows and reports comes from its answer. */
export function judgeSync(facts: SyncFacts, nowMs: number): SyncState {
    const isMissing = isNetworkMissing(facts, nowMs);
    const hasWaitingChanges = facts.waitingSinceMs != null;

    // Before the network: once it is back, the changes would still wait for the person to sign in.
    if (facts.isSessionExpired) {
        return {
            kind: "session_expired",
            isNetworkMissing: isMissing,
            hasWaitingChanges,
        };
    }
    if (facts.hasStartFailed) {
        return { kind: "unavailable", isNetworkMissing: isMissing };
    }
    if (isMissing) {
        const isStuck =
            hasWaitingChanges &&
            // A browser that knows that it is offline already says so.
            facts.isBrowserOnline &&
            hasLasted(facts.troubleSinceMs, STUCK_CHANGES_MS, nowMs);

        return {
            kind: "offline",
            isNetworkMissing: true,
            hasWaitingChanges,
            stuckSinceMs: isStuck ? facts.troubleSinceMs : null,
        };
    }

    return {
        kind: "online",
        isNetworkMissing: false,
        hasSynced: facts.hasSynced,
        reception: judgeReception(facts, nowMs),
        sending: judgeSending(facts, nowMs),
    };
}

/** What keeps the data from arriving, for the notices of the pages. */
export type SyncObstacle =
    /** The person must sign in again. */
    | "session"
    /** A connection would be enough. */
    | "network"
    /** The network is there, but the data do not come. The sync status tells why. */
    | "blocked";

export type SyncView = {
    /** The title of the menu, which the button of the header reads too. */
    statusKey: string;
    icon: "cloud_done" | "cloud_off" | "cloud_sync" | "cloud_upload";
    tone: "good" | "neutral" | "error";
    /** What is wrong and what to do, under the title. */
    alertKey: string | null;
    changes: SyncChangesView | null;
    obstacle: SyncObstacle | null;
    /** Whether the page offers to sign in again, in a banner. */
    asksToSignIn: boolean;
};

/** What the menu says of the changes that wait. */
export type SyncChangesView = {
    /** For the button of the header. */
    labelKey: string;
    titleKey: string;
    bodyKey: string | null;
    /** The date in the body. */
    since: Date | null;
    tone: "waiting" | "alert" | "error";
};

const WAITING_CHANGES: SyncChangesView = {
    labelKey: "sync.changesWaiting",
    titleKey: "sync.changesWaiting",
    bodyKey: null,
    since: null,
    tone: "waiting",
};

function describeOfflineChanges(
    state: SyncState & { kind: "offline" },
): SyncChangesView | null {
    if (state.stuckSinceMs !== null) {
        return {
            labelKey: "sync.changesStuck.title",
            titleKey: "sync.changesStuck.title",
            bodyKey: "sync.changesStuck.body",
            since: new Date(state.stuckSinceMs),
            tone: "alert",
        };
    }

    return state.hasWaitingChanges
        ? { ...WAITING_CHANGES, titleKey: "sync.changesWaitingForNetwork" }
        : null;
}

function describeSending(sending: SyncSending): SyncChangesView | null {
    switch (sending.kind) {
        case "blocked":
            return {
                labelKey: "sync.queueBlocked.title",
                titleKey: "sync.queueBlocked.title",
                bodyKey: "sync.queueBlocked.body",
                since: new Date(sending.since),
                tone: "alert",
            };
        case "failing":
            return {
                labelKey: "sync.outboxCommitFailed.title",
                titleKey: "sync.outboxCommitFailed.title",
                bodyKey: "sync.outboxCommitFailed.body",
                since: null,
                tone: "error",
            };
        case "waiting":
            return WAITING_CHANGES;
        default:
            return null;
    }
}

function describeOnline(
    state: SyncState & { kind: "online" },
): Pick<SyncView, "statusKey" | "icon" | "tone"> {
    const isReceptionFailing = state.reception === "failing";
    const isSendingFailing =
        state.sending.kind === "failing" || state.sending.kind === "blocked";

    if (isReceptionFailing && !isSendingFailing && state.hasSynced) {
        return {
            statusKey: "sync.toolbarStatusStale",
            icon: "cloud_off",
            tone: "error",
        };
    }
    if (isReceptionFailing) {
        return {
            statusKey: "sync.toolbarStatusBlocked",
            icon: "cloud_off",
            tone: "error",
        };
    }
    if (isSendingFailing) {
        return {
            statusKey: "sync.toolbarStatusNotSending",
            icon: "cloud_upload",
            tone: "error",
        };
    }
    if (state.sending.kind === "sending") {
        return {
            statusKey: "sync.toolbarStatusUploading",
            icon: "cloud_sync",
            tone: "neutral",
        };
    }
    if (state.reception === "receiving") {
        return {
            statusKey: "sync.toolbarStatusDownloading",
            icon: "cloud_sync",
            tone: "neutral",
        };
    }

    return state.reception === "connecting"
        ? {
              statusKey: "sync.toolbarStatusConnecting",
              icon: "cloud_sync",
              tone: "neutral",
          }
        : {
              statusKey: "sync.toolbarStatusLive",
              icon: "cloud_done",
              tone: "good",
          };
}

/** What the header, the menu, the notices and the banner show for a state. They read it, and judge nothing. */
export function describeSync(state: SyncState): SyncView {
    switch (state.kind) {
        case "session_expired":
            return {
                statusKey: "sync.toolbarStatusSessionExpired",
                icon: "cloud_off",
                tone: "error",
                alertKey: "auth.sessionExpired",
                changes: state.hasWaitingChanges ? WAITING_CHANGES : null,
                obstacle: "session",
                asksToSignIn: true,
            };
        case "unavailable":
            return {
                statusKey: "sync.toolbarStatusUnavailable",
                icon: "cloud_off",
                tone: "error",
                alertKey: null,
                changes: null,
                obstacle: "blocked",
                asksToSignIn: false,
            };
        case "offline":
            return {
                statusKey: "sync.toolbarStatusOffline",
                icon: state.stuckSinceMs === null ? "cloud_off" : "cloud_upload",
                tone: state.stuckSinceMs === null ? "neutral" : "error",
                alertKey: null,
                changes: describeOfflineChanges(state),
                obstacle: "network",
                asksToSignIn: false,
            };
        case "online": {
            const view = describeOnline(state);

            return {
                ...view,
                alertKey:
                    state.reception === "failing"
                        ? "sync.downloadFailed"
                        : null,
                changes: describeSending(state.sending),
                // PowerSync shows no new data while changes cannot leave.
                obstacle: view.tone === "error" ? "blocked" : null,
                asksToSignIn: false,
            };
        }
    }
}
