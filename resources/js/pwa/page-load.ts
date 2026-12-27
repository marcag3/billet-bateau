import { shallowRef } from "vue";
import type { RouteLocationNormalized, Router } from "vue-router";
import { swConfig } from "../routes/app";
import { fetchFromServer, ServerUnreachableError } from "../services/http.client";
import {
    clearChunkReloadGuard,
    isChunkStored,
    isLazyChunkLoadError,
    loadAddress,
    reloadForMissingChunk,
} from "./stale-chunks";

type PageLoadFailure = {
    /** The page that was asked for, as `router.push()` takes it. */
    address: string;
    /** A `ServerUnreachableError` when a connection would be enough. */
    error: unknown;
};

/** Past this, the app says that the page needs a connection. The page still opens if its script arrives later. */
export const PAGE_TIMEOUT_MS = 10_000;

const PROBE_TIMEOUT_MS = 5_000;

/** The last page asked for, as long as its script is missing. The page before it is still shown, if there was one. */
export const pageLoadFailure = shallowRef<PageLoadFailure | null>(null);

/**
 * Whether the app itself answers, rather than a gateway or the login page of a Wi-Fi. The browser gives the same error
 * for a script that a new version replaced and for a network that is cut. The service worker does not store this address.
 */
async function isServerAnswering(): Promise<boolean> {
    try {
        const response = await fetchFromServer(swConfig.url(), {
            cache: "no-store",
            signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        });

        return (
            response.ok &&
            response.headers.get("Content-Type")?.includes("json") === true
        );
    } catch {
        return false;
    }
}

/** The router replaces the function that loads a page with the page. */
function hasScriptToLoad(to: RouteLocationNormalized): boolean {
    return to.matched.some(
        (record) => typeof record.components?.default === "function",
    );
}

/**
 * When the script of a page is missing: loads the app again if a new version replaced it, else stays on the current page
 * and fills `pageLoadFailure`. To call after the other guards are registered.
 */
export function registerLazyChunkReloadHandlers(router: Router): void {
    if (!import.meta.env.PROD) {
        return;
    }

    const handledErrors = new WeakSet<object>();
    let requested: RouteLocationNormalized | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function reportUnreachable(to: RouteLocationNormalized, cause?: unknown): void {
        pageLoadFailure.value = {
            address: to.fullPath,
            error: new ServerUnreachableError(to.fullPath, { cause }),
        };
    }

    async function openMissingPage(
        to: RouteLocationNormalized,
        error: unknown,
    ): Promise<void> {
        const address = router.resolve(to.fullPath).href;
        const isAnswering = await isServerAnswering();
        const canLoad = isAnswering || (await isChunkStored(address, error));

        // Someone may have opened another page meanwhile.
        if (to !== requested) {
            return;
        }

        if (
            canLoad &&
            (await reloadForMissingChunk(address, { isServerAnswering: isAnswering }))
        ) {
            return;
        }

        if (isAnswering) {
            pageLoadFailure.value = { address: to.fullPath, error };
        } else {
            reportUnreachable(to, error);
        }
    }

    router.beforeEach(async (to) => {
        requested = to;
        clearTimeout(timer);

        // The browser does not ask again for a script that failed, or that it still waits for: only a page load does.
        if (
            pageLoadFailure.value?.address === to.fullPath &&
            (await isServerAnswering())
        ) {
            if (to === requested) {
                loadAddress(router.resolve(to.fullPath).href);
            }

            return false;
        }

        if (hasScriptToLoad(to)) {
            timer = setTimeout(() => reportUnreachable(to), PAGE_TIMEOUT_MS);
        }

        return true;
    });

    router.afterEach((to, _from, failure) => {
        if (to !== requested) {
            return;
        }

        clearTimeout(timer);
        if (failure === undefined) {
            pageLoadFailure.value = null;
        }
    });

    router.onError((error, to) => {
        if (to === requested) {
            clearTimeout(timer);
        }
        if (!isLazyChunkLoadError(error)) {
            return;
        }

        handledErrors.add(error);
        if (to === requested) {
            void openMissingPage(to, error);
        }
    });

    window.addEventListener("unhandledrejection", (event) => {
        if (!isLazyChunkLoadError(event.reason)) {
            return;
        }

        event.preventDefault();
        if (!handledErrors.has(event.reason)) {
            void reloadIfStale();
        }
    });

    // The first page may be the one that is missing.
    void router.isReady().then(clearChunkReloadGuard, () => undefined);
}

/** For a script that belongs to no page. */
async function reloadIfStale(): Promise<void> {
    if (await isServerAnswering()) {
        await reloadForMissingChunk(window.location.href, { isServerAnswering: true });
    }
}
