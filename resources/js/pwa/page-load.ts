import * as Sentry from "@sentry/vue";
import { shallowRef } from "vue";
import type { RouteLocationNormalized, Router } from "vue-router";
import { askUntilSessionStays, fetchFromServer, isGatewayStatus, ServerUnreachableError } from "../services/http.client";
import { APP_PAGE_HEADER } from "./constants";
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
    /** A `ServerUnreachableError` when a connection would be enough, not when the server or its gateway fails. */
    error: unknown;
};

/** Past this, the app says that the page needs a connection. The page still opens if its script arrives later. */
export const PAGE_TIMEOUT_MS = 10_000;

const PROBE_TIMEOUT_MS = 5_000;

/** The last page asked for, as long as its script is missing. The page before it is still shown, if there was one. */
export const pageLoadFailure = shallowRef<PageLoadFailure | null>(null);

/**
 * What a load of this address would show: the page of the server, its error, something else that answers in its place,
 * such as the login page of a Wi-Fi, a gateway without its server, or nothing. Only for the last two does the service
 * worker open the page stored on the device: see `respondWithShell()`. It leaves this request alone, which is not a page
 * load.
 *
 * The browser gives the same error for a script that a new version replaced and for a network that is cut.
 */
async function askForPage(address: string): Promise<"page" | "error" | "other" | "gateway" | "nothing"> {
    try {
        const answer = await askUntilSessionStays(() =>
            fetchFromServer(address, {
                cache: "no-store",
                headers: { Accept: "text/html" },
                signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
            }),
        );

        if (isGatewayStatus(answer.status)) {
            return "gateway";
        }

        if (!answer.ok) {
            return "error";
        }

        return answer.headers.has(APP_PAGE_HEADER) ? "page" : "other";
    } catch {
        return "nothing";
    }
}

/**
 * Reports a script that did not load, unless the network explains it: only a server that answers makes it a bug.
 *
 * @returns whether the server answers
 */
export async function reportMissingScript(error: unknown): Promise<boolean> {
    const isAnswering = (await askForPage(window.location.href)) === "page";
    if (isAnswering) {
        Sentry.captureException(error);
    }

    return isAnswering;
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
        const answer = await askForPage(address);
        const isAnswering = answer === "page";
        const opensStoredPage = answer === "gateway" || answer === "nothing";
        const canLoad = isAnswering || (opensStoredPage && (await isChunkStored(address, error)));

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

        if (answer === "other" || answer === "nothing") {
            reportUnreachable(to, error);
        } else {
            pageLoadFailure.value = { address: to.fullPath, error };
        }
    }

    router.beforeEach(async (to) => {
        requested = to;
        clearTimeout(timer);

        // The browser does not ask again for a script that failed, or that it still waits for: only a page load does.
        if (
            pageLoadFailure.value?.address === to.fullPath &&
            (await askForPage(router.resolve(to.fullPath).href)) === "page"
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

    window.addEventListener(
        "unhandledrejection",
        (event) => {
            if (!isLazyChunkLoadError(event.reason)) {
                return;
            }

            event.preventDefault();
            // Else Sentry would report a missing network.
            event.stopImmediatePropagation();
            if (!handledErrors.has(event.reason)) {
                void reloadIfStale(event.reason);
            }
        },
        // Before Sentry, whichever of the two listens first.
        { capture: true },
    );

    // The first page may be the one that is missing.
    void router.isReady().then(clearChunkReloadGuard, () => undefined);
}

/** For a script that belongs to no page, or the second one that a page misses. */
async function reloadIfStale(error: unknown): Promise<void> {
    if (await reportMissingScript(error)) {
        await reloadForMissingChunk(window.location.href, { isServerAnswering: true });
    }
}
