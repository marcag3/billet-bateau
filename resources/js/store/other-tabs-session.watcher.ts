import { dropRequestsOfEndedSession } from "../services/http.client";
import {
    AUTH_MARKER_STORAGE_KEY,
    SESSION_CHANGE_STORAGE_KEY,
} from "./auth-marker";

type AuthStoreForOtherTabs = {
    followOtherTabs: () => Promise<void>;
    revalidateAfterReconnect: () => Promise<boolean>;
};

/**
 * Drops what this tab waits for when another one signs in or out, staff or guest: they share the session of the browser.
 *
 * @param onChange
 * @returns stops it
 */
export function watchSessionChanges(
    onChange: () => void = () => undefined,
): () => void {
    const listener = new AbortController();

    window.addEventListener(
        "storage",
        ({ key }) => {
            if (key === SESSION_CHANGE_STORAGE_KEY) {
                dropRequestsOfEndedSession();
                onChange();
            }
        },
        { signal: listener.signal },
    );

    return () => listener.abort();
}

/**
 * Keeps the session the same in every tab. The browser only tells the other tabs of a change in the storage, and may
 * not tell one that sleeps: its return to the foreground looks again.
 *
 * @returns stops it
 */
export function watchOtherTabsSession(
    authStore: AuthStoreForOtherTabs,
): () => void {
    const listeners = new AbortController();

    // The mark is the same when the same person came back: the server may have saved what was dropped.
    const stopWatchingChanges = watchSessionChanges(
        () => void authStore.revalidateAfterReconnect(),
    );

    window.addEventListener(
        "storage",
        ({ key }) => {
            // `null`: the whole storage was cleared.
            if (key === AUTH_MARKER_STORAGE_KEY || key === null) {
                void authStore.followOtherTabs();
            }
        },
        { signal: listeners.signal },
    );

    document.addEventListener(
        "visibilitychange",
        () => {
            if (document.visibilityState === "visible") {
                void authStore.followOtherTabs();
            }
        },
        { signal: listeners.signal },
    );

    return () => {
        stopWatchingChanges();
        listeners.abort();
    };
}
