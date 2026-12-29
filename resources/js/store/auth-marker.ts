import { dropRequestsOfEndedSession } from "../services/http.client";
import {
    readDeviceValue,
    writeDeviceValue,
} from "../utilities/device-storage";

/**
 * Holds the id of the last user who signed in on this device, `SIGNED_OUT` once they signed out, or nothing: their
 * session expired, nobody signed in yet, or the storage is not available. The other tabs learn it from there: see
 * `watchOtherTabsSession()`.
 */
export const AUTH_MARKER_STORAGE_KEY = "app.hasAuthenticatedOnce";

/** Never the id of a user. */
const SIGNED_OUT = "signed-out";

/** Stands in for a storage that refuses to keep the mark: this tab would take its own session for an expired one. */
let unsavedMarker: string | null = null;

export function readAuthMarker(): string | null {
    return readDeviceValue(AUTH_MARKER_STORAGE_KEY) ?? unsavedMarker;
}

export function persistAuthMarker(marker: string | null): void {
    const isSaved = writeDeviceValue(AUTH_MARKER_STORAGE_KEY, marker);
    unsavedMarker = isSaved ? null : marker;
}

/** Another value each time someone signs in or out: the mark stays the same when the same person comes back. */
export const SESSION_CHANGE_STORAGE_KEY = "app.sessionChange";

/** Stands in for a storage that refuses to keep it. */
let unsavedChange: string | null = null;

export function readSessionChange(): string | null {
    return readDeviceValue(SESSION_CHANGE_STORAGE_KEY) ?? unsavedChange;
}

/**
 * To call once the mark says who is signed in, or when a guest signs in or out: it is the same session. The other tabs
 * hear of it: see `watchSessionChanges()`.
 */
export function recordSessionChange(): void {
    const change = `${Date.now()}-${Math.random()}`;
    unsavedChange = writeDeviceValue(SESSION_CHANGE_STORAGE_KEY, change) ? null : change;
    dropRequestsOfEndedSession();
}

/** In this tab only: it leaves for the page of Google, and the sign-in comes back as a page load. */
const RETURN_STORAGE_KEY = "app.isSigningInElsewhere";

/** To call before this tab leaves for a sign-in on another site. */
export function expectSessionChangeAfterReturn(): void {
    try {
        window.sessionStorage.setItem(RETURN_STORAGE_KEY, "1");
    } catch {
        // The change is then recorded once the server says who is signed in, if it is someone else.
    }
}

/**
 * To call before the first request of a page load. The mark does not say yet who is signed in: the other tabs ask the
 * server.
 */
export function recordSessionChangeAfterReturn(): void {
    try {
        if (window.sessionStorage.getItem(RETURN_STORAGE_KEY) === null) {
            return;
        }
        window.sessionStorage.removeItem(RETURN_STORAGE_KEY);
    } catch {
        return;
    }

    recordSessionChange();
}

/** The last user who signed in here, unless they signed out or their session expired. */
export function readSessionUserId(): string | null {
    return hasSignedOut() ? null : readAuthMarker();
}

export function hasSignedOut(): boolean {
    return readAuthMarker() === SIGNED_OUT;
}

/** After a sign-out, the server refuses the session too: that is no expiry, and a tab that sleeps must learn why. */
export function recordExpiredSession(): void {
    if (!hasSignedOut()) {
        persistAuthMarker(null);
    }
}

export function recordSignOut(): void {
    persistAuthMarker(SIGNED_OUT);
    recordSessionChange();
}

/**
 * Whether this user signed out, or someone else signed in, perhaps in another tab. The local data is then no longer
 * theirs. An expired session leaves it to them.
 */
export function hasLostLocalData(userId: string): boolean {
    const marker = readAuthMarker();

    return marker !== null && marker !== userId;
}
