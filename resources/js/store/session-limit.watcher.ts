import { SESSION_CONFIRMATION_STORAGE_KEY } from "./session-confirmation";

const CHECK_INTERVAL_MS = 60_000;

type AuthStoreForSessionLimit = {
    checkSessionLimit: () => Promise<void>;
};

/**
 * Applies the limit to an app that stays open. The timers of a sleeping device stop: its return to the
 * foreground checks too. Tabs follow each other, whether one closes or gets a confirmation.
 *
 * @returns stops it
 */
export function watchSessionLimit(authStore: AuthStoreForSessionLimit): () => void {
    const listeners = new AbortController();
    const { signal } = listeners;
    const check = (): void => void authStore.checkSessionLimit();

    const timer = setInterval(check, CHECK_INTERVAL_MS);
    signal.addEventListener("abort", () => clearInterval(timer));

    document.addEventListener(
        "visibilitychange",
        () => {
            if (document.visibilityState === "visible") {
                check();
            }
        },
        { signal },
    );
    window.addEventListener(
        "storage",
        ({ key }) => {
            // `null`: the whole storage was cleared.
            if (key === SESSION_CONFIRMATION_STORAGE_KEY || key === null) {
                check();
            }
        },
        { signal },
    );

    check();

    return () => listeners.abort();
}
