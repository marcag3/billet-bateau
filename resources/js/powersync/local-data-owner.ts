const LOCAL_DATA_OWNER_STORAGE_KEY = "billbateau.powersync.owner";

/** The user whose rows and unsent writes the local database holds. */
export function readLocalDataOwner(): string | null {
    try {
        return window.localStorage.getItem(LOCAL_DATA_OWNER_STORAGE_KEY);
    } catch {
        return null;
    }
}

export function writeLocalDataOwner(userId: string | null): void {
    try {
        if (userId === null) {
            window.localStorage.removeItem(LOCAL_DATA_OWNER_STORAGE_KEY);
        } else {
            window.localStorage.setItem(LOCAL_DATA_OWNER_STORAGE_KEY, userId);
        }
    } catch {
        // Storage may be unavailable (private mode); the logout wipe still applies.
    }
}
