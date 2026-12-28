import {
    InterceptedAnswerError,
    isGatewayStatus,
    isSessionStatus,
    JsonRequestError,
    ServerUnreachableError,
} from "../services/http.client";

/**
 * What an error of the exchange means, whoever worded it:
 *
 * - `network`: the request was cut, or nothing answered.
 * - `tab_closed`: the shared worker was using the local database of a tab that closed.
 * - `token`: the token of the sync service expired, and PowerSync asks for another one.
 * - `session`: the person must sign in again. The auth store decides it, and tells it.
 * - `gateway`: something answered in place of the app server: its proxy, as during a deploy, or the page of a Wi-Fi.
 * - `other`: a real failure.
 */
export type SyncErrorCause =
    | "network"
    | "tab_closed"
    | "token"
    | "session"
    | "gateway"
    | "other";

export type SyncError = {
    cause: SyncErrorCause;
    /** Whether our own requests failed. Otherwise, the error is about the sync service or the local database. */
    isFromAppServer: boolean;
    /** Technical: never the only text on the screen. */
    message: string;
    /** As PowerSync gave it, for its stack. */
    original: unknown;
};

const CODE_PREFIX = "app-server:";

/**
 * An error of our own requests to the app server. PowerSync passes errors on through a shared worker, which keeps
 * their name, message, code and status, and loses their class.
 */
export class AppServerSyncError extends Error {
    readonly code: string;

    constructor(cause: SyncErrorCause, message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = "AppServerSyncError";
        this.code = `${CODE_PREFIX}${cause}`;
    }
}

/** Of an error that a request to the app server has just thrown. */
export function findAppServerErrorCause(error: unknown): SyncErrorCause {
    if (error instanceof InterceptedAnswerError) {
        return "gateway";
    }
    if (error instanceof ServerUnreachableError) {
        return "network";
    }
    if (error instanceof JsonRequestError) {
        if (isSessionStatus(error.status)) {
            return "session";
        }

        return isGatewayStatus(error.status) ? "gateway" : "other";
    }

    return findCauseInText(formatSyncErrorMessage(error));
}

/** To rethrow what failed in a request to the app server, so that `readSyncError()` knows it on the other side. */
export function toAppServerSyncError(error: unknown): AppServerSyncError {
    return error instanceof AppServerSyncError
        ? error
        : new AppServerSyncError(
              findAppServerErrorCause(error),
              formatSyncErrorMessage(error),
              { cause: error },
          );
}

/** The names that an error may carry before its text. */
const ERROR_NAME_PREFIX =
    /^(?:(?:TypeError|Error|AbortError|AbortOperation|NetworkError|TimeoutError): )+/;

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

/** During the rotation of the token, and the end of the stream before the next one. */
const TOKEN_PATTERN = /jwt has expired|psync_s2103|error: closed/i;

/** The network has nothing to do with it: PowerSync goes on with another tab at its next attempt. */
const TAB_CLOSED_PATTERN =
    /\b(?:called operation on closed remote|remote peer closed with request in flight|tab closed while handling)\b/i;

/** For the errors of PowerSync and of the browser, which only have a text. Ours have a code. */
function findCauseInText(message: string): SyncErrorCause {
    const text = message.trim().replace(ERROR_NAME_PREFIX, "");

    if (NETWORK_ERROR_PATTERNS.some((pattern) => pattern.test(text))) {
        return "network";
    }
    if (TAB_CLOSED_PATTERN.test(message)) {
        return "tab_closed";
    }

    return TOKEN_PATTERN.test(message) ? "token" : "other";
}

/** Null without an error. */
export function readSyncError(error: unknown): SyncError | null {
    const message = formatSyncErrorMessage(error);

    if (message.trim().length === 0) {
        return null;
    }

    const code = (error as { code?: unknown }).code;
    const isFromAppServer =
        typeof code === "string" && code.startsWith(CODE_PREFIX);

    return {
        cause: isFromAppServer
            ? (code.slice(CODE_PREFIX.length) as SyncErrorCause)
            : findCauseInText(message),
        isFromAppServer,
        message,
        original: error,
    };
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
