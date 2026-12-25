import {
    readDeviceValue,
    writeDeviceValue,
} from "../utilities/device-storage";

export const SESSION_CONFIRMATION_STORAGE_KEY = "app.sessionConfirmation";

const HOUR_MS = 3_600_000;

/** Past this without the server confirming the session, the local data closes. */
export const SESSION_LIMIT_MS = 7 * 24 * HOUR_MS;

/** From then on, staff are told the deadline. */
export const SESSION_WARNING_MS = SESSION_LIMIT_MS - 2 * 24 * HOUR_MS;

/** An app that stays open online asks the server again after this. */
export const SESSION_RECHECK_MS = HOUR_MS;

/** Spares the storage: the time since the last write counts all the same, unless the clock goes back. */
const WRITE_INTERVAL_MS = 5 * 60_000;

/**
 * The time without the server adds up from one look at the clock to the next, rather than from a date:
 * moving the clock back then gives back none of the days already counted.
 */
type SessionConfirmation = {
    userId: string;
    elapsedMs: number;
    /** The clock of the device when `elapsedMs` was counted. */
    seenAt: number;
};

/** Stands in for a storage that refuses to keep the record. */
let unsavedConfirmation: SessionConfirmation | null = null;

function readConfirmation(): SessionConfirmation | null {
    try {
        const stored = JSON.parse(
            readDeviceValue(SESSION_CONFIRMATION_STORAGE_KEY) ?? "null",
        ) as Partial<SessionConfirmation> | null;

        if (
            typeof stored?.userId === "string" &&
            Number.isFinite(stored.elapsedMs) &&
            Number.isFinite(stored.seenAt)
        ) {
            return stored as SessionConfirmation;
        }
    } catch {
        // Not a record of this app.
    }

    return unsavedConfirmation;
}

function writeConfirmation(confirmation: SessionConfirmation): void {
    const isSaved = writeDeviceValue(
        SESSION_CONFIRMATION_STORAGE_KEY,
        JSON.stringify(confirmation),
    );
    unsavedConfirmation = isSaved ? null : confirmation;
}

/** The server just said that this user is signed in. */
export function recordSessionConfirmation(userId: string): void {
    writeConfirmation({ userId, elapsedMs: 0, seenAt: Date.now() });
}

export function forgetSessionConfirmation(): void {
    unsavedConfirmation = null;
    writeDeviceValue(SESSION_CONFIRMATION_STORAGE_KEY, null);
}

/**
 * How long this user has worked without the server confirming their session. Counts from now when the
 * device has no record of them, as after an update from a version that kept none.
 */
export function timeSinceSessionConfirmation(userId: string): number {
    const confirmation = readConfirmation();

    if (confirmation === null || confirmation.userId !== userId) {
        recordSessionConfirmation(userId);

        return 0;
    }

    const now = Date.now();
    const sinceSeenMs = now - confirmation.seenAt;
    const elapsedMs = confirmation.elapsedMs + Math.max(0, sinceSeenMs);
    const isLimitCrossed =
        confirmation.elapsedMs < SESSION_LIMIT_MS &&
        elapsedMs >= SESSION_LIMIT_MS;

    if (sinceSeenMs < 0 || sinceSeenMs >= WRITE_INTERVAL_MS || isLimitCrossed) {
        writeConfirmation({ userId, elapsedMs, seenAt: now });
    }

    return elapsedMs;
}
