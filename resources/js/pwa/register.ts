import {
    APP_SERVICE_WORKER_SCOPE,
    APP_SERVICE_WORKER_SCRIPT_URL,
    WORKER_ASSETS_SCOPE,
} from "./constants";
import { unloadWithoutAsking } from "./page-unload";
import { clearChunkReloadGuard } from "./stale-chunks";

let updateTriggersAttached = false;

function isProductionServiceWorkerEnvironment(): boolean {
    return (
        import.meta.env.PROD &&
        "serviceWorker" in navigator &&
        window.isSecureContext
    );
}

async function getServiceWorkerRegistration(): Promise<
    ServiceWorkerRegistration | undefined
> {
    return navigator.serviceWorker.getRegistration(APP_SERVICE_WORKER_SCOPE);
}

function getServiceWorkerScriptPath(worker: ServiceWorker): string {
    return new URL(worker.scriptURL).pathname;
}

function registrationHasExpectedScript(
    registration: ServiceWorkerRegistration,
): boolean {
    const worker =
        registration.active ??
        registration.waiting ??
        registration.installing;

    if (worker === null) {
        return true;
    }

    return (
        getServiceWorkerScriptPath(worker) === APP_SERVICE_WORKER_SCRIPT_URL
    );
}

async function ensureAppServiceWorker(): Promise<void> {
    let registration = await getServiceWorkerRegistration();

    if (
        registration !== undefined &&
        !registrationHasExpectedScript(registration)
    ) {
        await registration.unregister();
        registration = undefined;
    }

    if (registration !== undefined) {
        try {
            await registration.update();
        } catch (error: unknown) {
            // Often the network. Keep the one installed: without it, the app does not open offline.
            console.error("App service worker update failed:", error);
        }

        return;
    }

    try {
        const newRegistration = await navigator.serviceWorker.register(
            APP_SERVICE_WORKER_SCRIPT_URL,
            { scope: APP_SERVICE_WORKER_SCOPE },
        );
        await newRegistration.update();
    } catch (error: unknown) {
        console.error("App service worker registration failed:", error);
    }
}

async function registerForWorkerAssets(): Promise<void> {
    try {
        await navigator.serviceWorker.register(APP_SERVICE_WORKER_SCRIPT_URL, {
            scope: WORKER_ASSETS_SCOPE,
        });
    } catch (error: unknown) {
        console.error("Worker assets service worker registration failed:", error);
    }
}

/** Also finishes an installation that the network cut. */
async function checkForServiceWorkerUpdate(): Promise<void> {
    await Promise.all([ensureAppServiceWorker(), registerForWorkerAssets()]);
}

function attachServiceWorkerUpdateTriggers(): void {
    if (updateTriggersAttached) {
        return;
    }

    updateTriggersAttached = true;

    for (const type of ["focus", "online"]) {
        window.addEventListener(type, () => {
            void checkForServiceWorkerUpdate();
        });
    }
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
            void checkForServiceWorkerUpdate();
        }
    });
}

function listenForServiceWorkerControllerChange(): void {
    let refreshing = false;
    const hadController = Boolean(navigator.serviceWorker.controller);

    navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadController || refreshing) {
            return;
        }

        refreshing = true;
        clearChunkReloadGuard();
        unloadWithoutAsking(() => window.location.reload());
    });
}

export function registerAppServiceWorker(): void {
    if (!isProductionServiceWorkerEnvironment()) {
        return;
    }

    listenForServiceWorkerControllerChange();
    attachServiceWorkerUpdateTriggers();

    void checkForServiceWorkerUpdate();
}
