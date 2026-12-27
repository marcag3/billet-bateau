export const SYNC_CONNECTING_GRACE_MS = 8_000;

/** PowerSync tries again after 5 seconds: an error that outlives two attempts is not a short cut. */
export const SYNC_ERROR_GRACE_MS = 15_000;

/** Past this, staff should know that their changes do not leave, even if only the network is missing. */
export const STUCK_CHANGES_MS = 5 * 60_000;

export type SyncHealthPhase =
    | "unavailable"
    | "offline"
    | "idle"
    | "connecting"
    | "live"
    | "stale_local"
    | "sync_blocked";

export type SyncHealthSnapshot = {
    hasBootstrapped: boolean;
    persistenceUnavailable: boolean;
    bootstrapError: string;
    browserOnline: boolean;
    connected: boolean;
    connecting: boolean;
    uploading: boolean;
    downloading: boolean;
    hasSynced: boolean;
    lastSyncedAt: Date | undefined;
    downloadError: string;
    uploadError: string;
    userScopeHasSynced: boolean;
    connectingSinceMs: number | null;
    /** Since when the exchange with the server fails without a break, while the browser is online. */
    troubleSinceMs: number | null;
    /** Since when the download fails for another reason than the network. */
    downloadFaultSinceMs: number | null;
    /** Whether the app server answers while the exchange is cut, or null while nobody knows. See `watchServerAnswer()`. */
    serverAnswers: boolean | null;
};

export type DerivedSyncHealth = {
    phase: SyncHealthPhase;
    toolbarIcon: "cloud_done" | "cloud_off" | "cloud_sync" | "cloud_upload";
    toolbarSeverity: "none" | "warning" | "error";
    toolbarStatusKey: string;
};

export function isInsideConnectingGrace(
    connectingSinceMs: number | null,
    nowMs: number,
): boolean {
    if (connectingSinceMs == null) {
        return false;
    }

    return nowMs - connectingSinceMs < SYNC_CONNECTING_GRACE_MS;
}

function hasLasted(
    sinceMs: number | null,
    durationMs: number,
    nowMs: number,
): boolean {
    return sinceMs != null && nowMs - sinceMs >= durationMs;
}

export function formatSyncErrorMessage(error: unknown): string {
    if (error == null || error === "") {
        return "";
    }

    if (typeof error === "string") {
        return error;
    }

    if (error instanceof Error) {
        return error.message || error.name || "";
    }

    if (typeof error === "object") {
        const errObj = error as Record<string, unknown>;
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
            return JSON.stringify(error);
        } catch {
            return "";
        }
    }

    return String(error);
}

/**
 * @param input
 * @param nowMs
 */
export function deriveSyncHealth(
    input: SyncHealthSnapshot,
    nowMs: number,
): DerivedSyncHealth {
    if (input.persistenceUnavailable || input.bootstrapError.trim().length > 0) {
        return {
            phase: "unavailable",
            toolbarIcon: "cloud_off",
            toolbarSeverity: "error",
            toolbarStatusKey: "sync.toolbarStatusUnavailable",
        };
    }

    const obstacle = findSyncObstacle(input, nowMs);

    if (obstacle === "network") {
        return {
            phase: "offline",
            toolbarIcon: "cloud_off",
            toolbarSeverity: "none",
            toolbarStatusKey: "sync.toolbarStatusOffline",
        };
    }

    if (!input.hasBootstrapped) {
        return {
            phase: "idle",
            toolbarIcon: "cloud_off",
            toolbarSeverity: "none",
            toolbarStatusKey: "sync.toolbarStatusConnecting",
        };
    }

    const insideGrace = isInsideConnectingGrace(
        input.connectingSinceMs,
        nowMs,
    );
    const hasDownloadError = input.downloadError.trim().length > 0;

    if (input.connected && !hasDownloadError && input.uploading) {
        return {
            phase: "live",
            toolbarIcon: "cloud_sync",
            toolbarSeverity: "none",
            toolbarStatusKey: "sync.toolbarStatusUploading",
        };
    }

    if (input.connected && !hasDownloadError && input.downloading) {
        return {
            phase: "live",
            toolbarIcon: "cloud_sync",
            toolbarSeverity: "none",
            toolbarStatusKey: "sync.toolbarStatusDownloading",
        };
    }

    if (input.connected && !hasDownloadError) {
        return {
            phase: "live",
            toolbarIcon: "cloud_done",
            toolbarSeverity: "none",
            toolbarStatusKey: "sync.toolbarStatusLive",
        };
    }

    if (input.connected && hasDownloadError) {
        return {
            phase: "live",
            toolbarIcon: "cloud_sync",
            toolbarSeverity: "none",
            toolbarStatusKey: "sync.toolbarStatusLive",
        };
    }

    if (insideGrace && !hasDownloadError && !input.connected) {
        return {
            phase: "connecting",
            toolbarIcon: "cloud_sync",
            toolbarSeverity: "none",
            toolbarStatusKey: "sync.toolbarStatusConnecting",
        };
    }

    if (input.hasSynced && !input.connected) {
        return {
            phase: "stale_local",
            toolbarIcon: "cloud_off",
            toolbarSeverity: "warning",
            toolbarStatusKey: "sync.toolbarStatusStale",
        };
    }

    if (
        obstacle === null &&
        !isBenignPowerSyncAuthErrorMessage(input.downloadError)
    ) {
        return {
            phase: "connecting",
            toolbarIcon: "cloud_sync",
            toolbarSeverity: "none",
            toolbarStatusKey: "sync.toolbarStatusConnecting",
        };
    }

    return {
        phase: "sync_blocked",
        toolbarIcon: "cloud_off",
        toolbarSeverity: "error",
        toolbarStatusKey: "sync.toolbarStatusBlocked",
    };
}

/** The names that an error may carry before its text. Not `JsonRequestError`: there, the server answered. */
const ERROR_NAME_PREFIX =
    /^(?:(?:TypeError|Error|AbortError|AbortOperation|NetworkError|TimeoutError|ServerUnreachableError): )+/;

/**
 * How browsers and PowerSync word a request that was cut or stopped. Anchored: « upload failed » or
 * « transaction was aborted » are other problems.
 */
const NETWORK_ERROR_PATTERNS = [
    /^failed to fetch/i,
    /^networkerror when attempting to fetch/i,
    // Chrome, when an open stream is cut.
    /^network error$/i,
    /^network request failed/i,
    /^load failed/i,
    /^the network connection was lost/i,
    /^the internet connection appears to be offline/i,
    /net::err/i,
    /^the user aborted a request/i,
    /^the operation was aborted/i,
    /^signal is aborted without reason/i,
    /^bodystreambuffer was aborted/i,
    /^fetch is aborted/i,
    /^operation aborted by abort controller/i,
    /^pending fetch request to \S+ has been aborted/i,
    /^cancelling network request/i,
    /^abort request received/i,
    /^connection request (?:has been )?aborted/i,
    /^closing sync stream network requests/i,
    // A network that never answers.
    /^(?:sync stream connection|(?:write )?checkpoint request) timed out after \d+ms/i,
    /^signal timed out/i,
    /^the operation timed out/i,
    /^delaying due to previously encountered crud item/i,
    /^failed to (?:create|connect) websocket/i,
    /^websocket connection/i,
] as const;

/** Expected during PowerSync JWT rotation and stream teardown before reconnect. */
const BENIGN_POWERSYNC_RECONNECT_FRAGMENTS = [
    "jwt has expired",
    "psync_s2103",
    "error: closed",
] as const;

/**
 * The shared worker syncs through the local database of one of the tabs. When that tab closes or reloads, PowerSync
 * goes on with another one at its next attempt. Not a cut: the network has nothing to do with it.
 */
const CLOSED_TAB_PATTERN =
    /\b(?:called operation on closed remote|remote peer closed with request in flight|tab closed while handling)\b/i;

/** Expected when the Laravel session has expired; auth store prompts re-login. */
const BENIGN_POWERSYNC_AUTH_FRAGMENTS = ["unauthenticated"] as const;

/** Expected during deploys or upstream outages when fetching PowerSync credentials. */
const BENIGN_POWERSYNC_SERVER_FRAGMENTS = [
    "credentials failed with 502",
    "credentials failed with 503",
    "credentials failed with 504",
] as const;

function messageIncludesFragment(
    message: string,
    fragments: readonly string[],
): boolean {
    const text = message.toLowerCase();

    return fragments.some((fragment) => text.includes(fragment));
}

/**
 * @param message
 */
export function isBenignNetworkErrorMessage(message: string): boolean {
    const text = message.trim().replace(ERROR_NAME_PREFIX, "");

    return NETWORK_ERROR_PATTERNS.some((pattern) => pattern.test(text));
}

function isBenignPowerSyncReconnectErrorMessage(message: string): boolean {
    return messageIncludesFragment(
        message,
        BENIGN_POWERSYNC_RECONNECT_FRAGMENTS,
    );
}

/** Whether a tab has just closed. One that lasts means that PowerSync did not find another tab. */
function isRecentClosedTabError(
    message: string,
    sinceMs: number | null,
    nowMs: number,
): boolean {
    return (
        CLOSED_TAB_PATTERN.test(message) &&
        !hasLasted(sinceMs, SYNC_ERROR_GRACE_MS, nowMs)
    );
}

function isBenignPowerSyncAuthErrorMessage(message: string): boolean {
    return messageIncludesFragment(message, BENIGN_POWERSYNC_AUTH_FRAGMENTS);
}

function isBenignPowerSyncServerErrorMessage(message: string): boolean {
    return messageIncludesFragment(message, BENIGN_POWERSYNC_SERVER_FRAGMENTS);
}

/**
 * - `session`: it expired, and the person must sign in again.
 * - `download`: the data of the server do not arrive, for another reason than the network.
 */
type SyncAlert = "session" | "download";

/**
 * What staff should know about the errors of the exchange: neither a cut, which PowerSync repairs alone, nor a
 * download error that just appeared. An expired session does not repair itself.
 *
 * @param snapshot
 * @param nowMs
 */
export function findSyncAlert(
    snapshot: SyncHealthSnapshot,
    nowMs: number,
): SyncAlert | null {
    if (!snapshot.browserOnline) {
        return null;
    }

    if (
        isBenignPowerSyncAuthErrorMessage(snapshot.downloadError) ||
        isBenignPowerSyncAuthErrorMessage(snapshot.uploadError)
    ) {
        return "session";
    }

    return snapshot.downloadFaultSinceMs != null &&
        findSyncObstacle(snapshot, nowMs) === "blocked"
        ? "download"
        : null;
}

/** Whether each error of the exchange, if any, is a cut. */
function hasOnlyNetworkErrors(snapshot: SyncHealthSnapshot): boolean {
    return [snapshot.downloadError, snapshot.uploadError]
        .filter((error) => error.trim().length > 0)
        .every(isBenignNetworkErrorMessage);
}

/**
 * Whether the exchange is cut, or not made yet, for a reason that its errors cannot tell: the network may be
 * missing, or only the sync service.
 *
 * @param snapshot
 */
export function isServerAnswerInDoubt(snapshot: SyncHealthSnapshot): boolean {
    const isUploadCut = snapshot.uploadError.trim().length > 0;
    const isDownloadCut =
        !snapshot.connected &&
        (snapshot.connecting || snapshot.downloadError.trim().length > 0);

    return (
        snapshot.browserOnline &&
        hasOnlyNetworkErrors(snapshot) &&
        (isUploadCut || isDownloadCut)
    );
}

/**
 * Whether the network is known to be missing. The browser may believe it is online: a Wi-Fi without Internet.
 *
 * @param snapshot
 */
export function isNetworkMissing(snapshot: SyncHealthSnapshot): boolean {
    return !snapshot.browserOnline || snapshot.serverAnswers === false;
}

/**
 * - `network`: a connection would be enough.
 * - `blocked`: the network is there, but the data do not come. The sync status tells why.
 */
export type SyncObstacle = "network" | "blocked";

/**
 * What keeps the data from arriving, or null while they still can: a network that never answers and a
 * server that fails get some time before they count. The header, the notices and the sync menu all take
 * their reason from here.
 *
 * @param snapshot
 * @param nowMs
 */
export function findSyncObstacle(
    snapshot: SyncHealthSnapshot,
    nowMs: number,
): SyncObstacle | null {
    if (isNetworkMissing(snapshot)) {
        return "network";
    }

    // Its own delay: a server that comes back with the network may still be starting.
    const sinceMs = snapshot.downloadFaultSinceMs ?? snapshot.troubleSinceMs;
    if (!hasLasted(sinceMs, SYNC_ERROR_GRACE_MS, nowMs)) {
        return null;
    }

    if (snapshot.downloadFaultSinceMs != null || !hasOnlyNetworkErrors(snapshot)) {
        return "blocked";
    }

    // Connected again: PowerSync reports the last cut until the first data arrive.
    return snapshot.connected ? null : "network";
}

/**
 * Whether the network has been missing for so long that waiting changes are worth an alert. A browser
 * that knows it is offline already says so.
 *
 * @param snapshot
 * @param nowMs
 */
export function areWaitingChangesStuck(
    snapshot: SyncHealthSnapshot,
    nowMs: number,
): boolean {
    return (
        snapshot.browserOnline &&
        findSyncObstacle(snapshot, nowMs) === "network" &&
        hasLasted(snapshot.troubleSinceMs, STUCK_CHANGES_MS, nowMs)
    );
}

/**
 * Whether an upload failure should be hidden: a cut or a tab that closed, which PowerSync repairs alone.
 *
 * @param formattedMessage
 * @param options
 */
export function isBenignUploadFailureForSyncHealth(
    formattedMessage: string,
    options: {
        browserOnline: boolean;
        connectingSinceMs: number | null;
        troubleSinceMs: number | null;
        nowMs: number;
    },
): boolean {
    if (formattedMessage.trim().length === 0) {
        return true;
    }

    if (!options.browserOnline) {
        return true;
    }

    if (isInsideConnectingGrace(options.connectingSinceMs, options.nowMs)) {
        return true;
    }

    return (
        isBenignNetworkErrorMessage(formattedMessage) ||
        isRecentClosedTabError(
            formattedMessage,
            options.troubleSinceMs,
            options.nowMs,
        )
    );
}

/**
 * Whether a sync upload error should be reported to Sentry (same visibility as outbox commit error).
 *
 * @param formattedMessage
 * @param snapshot
 * @param nowMs
 */
export function shouldReportUploadSyncErrorToSentry(
    formattedMessage: string,
    snapshot: SyncHealthSnapshot,
    nowMs: number,
): boolean {
    if (formattedMessage.trim().length === 0) {
        return false;
    }

    return !isBenignUploadFailureForSyncHealth(formattedMessage, {
        browserOnline: snapshot.browserOnline,
        connectingSinceMs: snapshot.connectingSinceMs,
        troubleSinceMs: snapshot.troubleSinceMs,
        nowMs,
    });
}

/**
 * Whether a sync download error should be reported to Sentry (when sync is blocked in the UI).
 *
 * @param downloadError
 * @param snapshot
 * @param nowMs
 */
export function shouldReportDownloadSyncErrorToSentry(
    downloadError: string,
    snapshot: SyncHealthSnapshot,
    nowMs: number,
): boolean {
    if (downloadError.trim().length === 0) {
        return false;
    }

    if (
        shouldSuppressPowerSyncErrorForSentry(downloadError, {
            browserOnline: snapshot.browserOnline,
            connectingSinceMs: snapshot.connectingSinceMs,
            downloadFaultSinceMs: snapshot.downloadFaultSinceMs,
            nowMs,
        })
    ) {
        return false;
    }

    return deriveSyncHealth(snapshot, nowMs).phase === "sync_blocked";
}

/**
 * Whether a PowerSync error should be suppressed before reporting to Sentry.
 *
 * @param message
 * @param options
 */
export function shouldSuppressPowerSyncErrorForSentry(
    message: string,
    options: {
        browserOnline: boolean;
        connectingSinceMs: number | null;
        downloadFaultSinceMs: number | null;
        nowMs: number;
    },
): boolean {
    if (message.trim().length === 0) {
        return true;
    }

    if (!options.browserOnline) {
        return true;
    }

    // Each attempt starts this delay again: alone, it would hide a server that always refuses at once.
    if (
        isInsideConnectingGrace(options.connectingSinceMs, options.nowMs) &&
        !hasLasted(
            options.downloadFaultSinceMs,
            SYNC_ERROR_GRACE_MS,
            options.nowMs,
        )
    ) {
        return true;
    }

    // A cut that lasts while the app server answers is a sync service that is down.
    const isCut =
        isBenignNetworkErrorMessage(message) &&
        !hasLasted(
            options.downloadFaultSinceMs,
            SYNC_ERROR_GRACE_MS,
            options.nowMs,
        );

    return (
        isCut ||
        isBenignPowerSyncReconnectErrorMessage(message) ||
        isRecentClosedTabError(
            message,
            options.downloadFaultSinceMs,
            options.nowMs,
        ) ||
        isBenignPowerSyncAuthErrorMessage(message) ||
        isBenignPowerSyncServerErrorMessage(message)
    );
}
