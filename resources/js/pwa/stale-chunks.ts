const CHUNK_RELOAD_GUARD_KEY = "app:chunk-reload";

export function clearChunkReloadGuard(): void {
    sessionStorage.removeItem(CHUNK_RELOAD_GUARD_KEY);
}

export function isLazyChunkLoadError(error: unknown): boolean {
    const message =
        error instanceof Error
            ? error.message
            : typeof error === "string"
              ? error
              : "";

    return (
        /Failed to fetch dynamically imported module/i.test(message) ||
        /Importing a module script failed/i.test(message) ||
        /is not a valid JavaScript MIME type/i.test(message) ||
        /error loading dynamically imported module/i.test(message) ||
        /Unable to preload CSS/i.test(message)
    );
}

async function clearAppRuntimeCaches(): Promise<void> {
    if (!("caches" in window)) {
        return;
    }

    const cacheNames = await caches.keys();

    await Promise.all(
        cacheNames
            .filter((name) => name.startsWith("app-"))
            .map((name) => caches.delete(name)),
    );
}

/** The public pages have none, and must leave the one of the staff app alone. */
async function findServiceWorkerOf(
    address: string,
): Promise<ServiceWorkerRegistration | undefined> {
    return "serviceWorker" in navigator
        ? navigator.serviceWorker.getRegistration(address)
        : undefined;
}

/** `assign()` alone does not load the address that is already open when it holds a `#`. */
export function loadAddress(address: string): void {
    const target = new URL(address, window.location.href);
    const current = new URL(window.location.href);

    if (target.pathname === current.pathname && target.search === current.search) {
        window.location.reload();
    } else {
        window.location.assign(address);
    }
}

/**
 * Loads the app again, at most twice in a row. The second time, it first empties the caches: only the server can
 * fill them again, so never without it.
 *
 * @returns whether the app is loading again
 */
export async function reloadForMissingChunk(
    address: string,
    { isServerAnswering }: { isServerAnswering: boolean },
): Promise<boolean> {
    const attempt = sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY);

    if (attempt === "2" || (attempt === "1" && !isServerAnswering)) {
        return false;
    }

    if (attempt === "1") {
        const registration = await findServiceWorkerOf(address);
        if (registration !== undefined) {
            try {
                await registration.update();
            } catch {
                return false;
            }
            await clearAppRuntimeCaches();
        }
        sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, "2");
    } else {
        sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, "1");
    }

    loadAddress(address);

    return true;
}

/** Whether the service worker can open this address without network, with the chunk that the browser did not get. */
export async function isChunkStored(
    address: string,
    error: unknown,
): Promise<boolean> {
    const chunkUrl = /https?:\/\/\S+/.exec(String(error))?.[0];

    return (
        chunkUrl !== undefined &&
        (await findServiceWorkerOf(address))?.active != null &&
        (await caches.match(chunkUrl, { ignoreVary: true })) !== undefined
    );
}
