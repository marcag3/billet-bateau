import { AUTH_MARKER_STORAGE_KEY } from "./auth.store";

type AuthStoreForOtherTabs = {
    followOtherTabs: () => Promise<void>;
};

/**
 * Keeps the session the same in every tab. The browser only tells the other tabs of a change in the storage.
 *
 * @returns stops it
 */
export function watchOtherTabsSession(
    authStore: AuthStoreForOtherTabs,
): () => void {
    const listeners = new AbortController();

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

    return () => listeners.abort();
}
