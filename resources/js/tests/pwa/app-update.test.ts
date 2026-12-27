import { flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
    APP_SERVICE_WORKER_SCOPE,
    APP_SERVICE_WORKER_SCRIPT_URL,
    WORKER_ASSETS_SCOPE,
} from "../../pwa/constants";
import {
    isLazyChunkLoadError,
    reloadForMissingChunk,
} from "../../pwa/stale-chunks";

const CHUNK_RELOAD_GUARD_KEY = "app:chunk-reload";

describe("pwa", () => {
    describe("isLazyChunkLoadError", () => {
        it("detects vite dynamic import failures", () => {
            expect(
                isLazyChunkLoadError(
                    new Error(
                        "Failed to fetch dynamically imported module: https://example.test/build/assets/AppBoatsPage-abc123.js",
                    ),
                ),
            ).toBe(true);
        });

        it("detects safari module script failures", () => {
            expect(
                isLazyChunkLoadError(
                    new Error("Importing a module script failed."),
                ),
            ).toBe(true);
        });

        it("detects the page that safari gets in place of a script that a new version replaced", () => {
            expect(
                isLazyChunkLoadError(
                    new TypeError(
                        "'text/html' is not a valid JavaScript MIME type.",
                    ),
                ),
            ).toBe(true);
        });

        it("detects firefox dynamic import failures", () => {
            expect(
                isLazyChunkLoadError(
                    new Error(
                        "error loading dynamically imported module: https://example.test/build/assets/chunk.js",
                    ),
                ),
            ).toBe(true);
        });

        it("ignores unrelated router errors", () => {
            expect(isLazyChunkLoadError(new Error("Navigation cancelled"))).toBe(
                false,
            );
        });
    });

    describe("reloadForMissingChunk", () => {
        const href = "https://example.test/app/programs";

        afterEach(() => {
            sessionStorage.removeItem(CHUNK_RELOAD_GUARD_KEY);
            vi.unstubAllGlobals();
        });

        function stubBrowser() {
            const reload = vi.fn();
            const assign = vi.fn();
            const deleteCache = vi.fn().mockResolvedValue(true);
            const keys = vi.fn().mockResolvedValue(["app-shell-old", "other"]);
            vi.stubGlobal("location", { href, reload, assign });
            vi.stubGlobal("caches", { keys, delete: deleteCache });
            vi.stubGlobal("navigator", {
                serviceWorker: {
                    getRegistration: vi.fn().mockResolvedValue({
                        update: vi.fn().mockResolvedValue(undefined),
                    }),
                },
            });

            return { reload, assign, deleteCache };
        }

        it("reloads once for stale chunk errors", async () => {
            const { reload, deleteCache } = stubBrowser();

            expect(
                await reloadForMissingChunk(href, { isServerAnswering: true }),
            ).toBe(true);
            expect(reload).toHaveBeenCalledOnce();
            expect(deleteCache).not.toHaveBeenCalled();
            expect(sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)).toBe("1");
        });

        it("opens the page that was asked for", async () => {
            const { reload, assign } = stubBrowser();

            await reloadForMissingChunk("/app/profile", {
                isServerAnswering: true,
            });

            expect(assign).toHaveBeenCalledExactlyOnceWith("/app/profile");
            expect(reload).not.toHaveBeenCalled();
        });

        it("does not reload again when escalation already ran", async () => {
            const { reload } = stubBrowser();
            sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, "2");

            expect(
                await reloadForMissingChunk(href, { isServerAnswering: true }),
            ).toBe(false);
            expect(reload).not.toHaveBeenCalled();
        });

        it("escalates on second stale chunk error by clearing caches", async () => {
            const { reload, deleteCache } = stubBrowser();
            sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, "1");

            expect(
                await reloadForMissingChunk(href, { isServerAnswering: true }),
            ).toBe(true);

            expect(reload).toHaveBeenCalledOnce();
            expect(deleteCache).toHaveBeenCalledExactlyOnceWith("app-shell-old");
            expect(sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)).toBe("2");
        });

        it("leaves the caches of the staff app alone on a public page, which no service worker covers", async () => {
            const { reload, deleteCache } = stubBrowser();
            vi.mocked(navigator.serviceWorker.getRegistration).mockResolvedValue(
                undefined,
            );
            sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, "1");

            await reloadForMissingChunk(href, { isServerAnswering: true });

            expect(reload).toHaveBeenCalledOnce();
            expect(deleteCache).not.toHaveBeenCalled();
        });

        it("keeps the caches when the network drops before the new version is found", async () => {
            const { reload, deleteCache } = stubBrowser();
            vi.mocked(navigator.serviceWorker.getRegistration).mockResolvedValue({
                update: vi.fn().mockRejectedValue(new TypeError("Failed to update")),
            } as unknown as ServiceWorkerRegistration);
            sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, "1");

            expect(
                await reloadForMissingChunk(href, { isServerAnswering: true }),
            ).toBe(false);

            expect(reload).not.toHaveBeenCalled();
            expect(deleteCache).not.toHaveBeenCalled();
        });

        it("never clears the caches without the server, which alone can fill them again", async () => {
            const { reload, deleteCache } = stubBrowser();
            sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, "1");

            expect(
                await reloadForMissingChunk(href, { isServerAnswering: false }),
            ).toBe(false);

            expect(reload).not.toHaveBeenCalled();
            expect(deleteCache).not.toHaveBeenCalled();
        });
    });

    describe("registerAppServiceWorker", () => {
        afterEach(() => {
            vi.unstubAllEnvs();
            vi.unstubAllGlobals();
            vi.resetModules();
        });

        function stubServiceWorkerEnvironment({
            controller = null,
            existingRegistration = undefined,
            registrationScriptUrl = APP_SERVICE_WORKER_SCRIPT_URL,
        }: {
            controller?: object | null;
            existingRegistration?:
                | {
                      update: ReturnType<typeof vi.fn>;
                      unregister?: ReturnType<typeof vi.fn>;
                      active?: { scriptURL: string } | null;
                      waiting?: { scriptURL: string } | null;
                      installing?: { scriptURL: string } | null;
                  }
                | undefined;
            registrationScriptUrl?: string;
        } = {}) {
            const register = vi.fn().mockResolvedValue({
                update: vi.fn(),
            });
            const registration = existingRegistration
                ? {
                      ...existingRegistration,
                      active: existingRegistration.active ?? {
                          scriptURL: `https://example.test${registrationScriptUrl}`,
                      },
                      waiting: existingRegistration.waiting ?? null,
                      installing: existingRegistration.installing ?? null,
                      unregister:
                          existingRegistration.unregister ??
                          vi.fn().mockResolvedValue(true),
                  }
                : undefined;
            const getRegistration = vi
                .fn()
                .mockResolvedValue(registration);
            const addEventListener = vi.fn();

            vi.stubGlobal("navigator", {
                serviceWorker: {
                    controller,
                    register,
                    getRegistration,
                    addEventListener,
                    ready: Promise.resolve({ update: vi.fn() }),
                },
            });
            vi.stubGlobal("window", {
                addEventListener: vi.fn(),
                isSecureContext: true,
            });
            vi.stubGlobal("document", {
                addEventListener: vi.fn(),
            });

            return { register, getRegistration, existingRegistration: registration };
        }

        async function loadRegisterModule() {
            vi.stubEnv("PROD", true);
            return import("../../pwa/register");
        }

        it("registers the scoped service worker when none exists", async () => {
            const { register } = stubServiceWorkerEnvironment();
            const { registerAppServiceWorker } = await loadRegisterModule();

            registerAppServiceWorker();

            await vi.waitFor(() => {
                expect(register).toHaveBeenCalledWith(
                    APP_SERVICE_WORKER_SCRIPT_URL,
                    { scope: APP_SERVICE_WORKER_SCOPE },
                );
            });
        });

        it("also covers the scripts of the web workers, which no page scope reaches", async () => {
            const { register } = stubServiceWorkerEnvironment();
            const { registerAppServiceWorker } = await loadRegisterModule();

            registerAppServiceWorker();

            await vi.waitFor(() => {
                expect(register).toHaveBeenCalledWith(
                    APP_SERVICE_WORKER_SCRIPT_URL,
                    { scope: WORKER_ASSETS_SCOPE },
                );
            });
        });

        it("updates when a registration already exists at the expected script", async () => {
            const update = vi.fn();
            const { register } = stubServiceWorkerEnvironment({
                existingRegistration: { update },
            });
            const { registerAppServiceWorker } = await loadRegisterModule();

            registerAppServiceWorker();

            await vi.waitFor(() => {
                expect(update).toHaveBeenCalled();
            });

            expect(register).not.toHaveBeenCalledWith(
                APP_SERVICE_WORKER_SCRIPT_URL,
                { scope: APP_SERVICE_WORKER_SCOPE },
            );
        });

        it("keeps the service worker when the device is offline, for the next start", async () => {
            vi.spyOn(console, "error").mockImplementation(() => undefined);
            const update = vi
                .fn()
                .mockRejectedValue(new TypeError("Failed to update a ServiceWorker"));
            const unregister = vi.fn().mockResolvedValue(true);
            const { register } = stubServiceWorkerEnvironment({
                existingRegistration: { update, unregister },
            });
            const { registerAppServiceWorker } = await loadRegisterModule();

            registerAppServiceWorker();
            await vi.waitFor(() => {
                expect(update).toHaveBeenCalled();
            });
            await flushPromises();

            expect(unregister).not.toHaveBeenCalled();
            expect(register).not.toHaveBeenCalledWith(
                APP_SERVICE_WORKER_SCRIPT_URL,
                { scope: APP_SERVICE_WORKER_SCOPE },
            );
        });

        it("installs again when the network returns, after a cut stopped the first try", async () => {
            const { register } = stubServiceWorkerEnvironment();
            const { registerAppServiceWorker } = await loadRegisterModule();
            registerAppServiceWorker();
            await vi.waitFor(() => {
                expect(register).toHaveBeenCalledTimes(2);
            });

            const onOnline = vi
                .mocked(window.addEventListener)
                .mock.calls.find(([type]) => type === "online")?.[1];
            (onOnline as () => void)();

            await vi.waitFor(() => {
                expect(register).toHaveBeenCalledTimes(4);
            });
        });

        it("re-registers when an existing registration uses a stale script url", async () => {
            const update = vi.fn();
            const unregister = vi.fn().mockResolvedValue(true);
            const { register } = stubServiceWorkerEnvironment({
                existingRegistration: { update, unregister },
                registrationScriptUrl: "/app/sw.js",
            });
            const { registerAppServiceWorker } = await loadRegisterModule();

            registerAppServiceWorker();

            await vi.waitFor(() => {
                expect(unregister).toHaveBeenCalled();
                expect(register).toHaveBeenCalledWith(
                    APP_SERVICE_WORKER_SCRIPT_URL,
                    { scope: APP_SERVICE_WORKER_SCOPE },
                );
            });

            expect(update).not.toHaveBeenCalled();
        });

        it("registers when a controller is active but no registration exists", async () => {
            const { register } = stubServiceWorkerEnvironment({
                controller: {},
            });
            const { registerAppServiceWorker } = await loadRegisterModule();

            registerAppServiceWorker();

            await vi.waitFor(() => {
                expect(register).toHaveBeenCalledWith(
                    APP_SERVICE_WORKER_SCRIPT_URL,
                    { scope: APP_SERVICE_WORKER_SCOPE },
                );
            });
        });
    });

    describe("watchAuthenticatedServiceWorkerRegistration", () => {
        afterEach(() => {
            vi.unstubAllEnvs();
            vi.unstubAllGlobals();
            vi.resetModules();
        });

        it("registers only when protected routes are accessible", async () => {
            vi.stubEnv("PROD", true);

            const register = vi.fn().mockResolvedValue({ update: vi.fn() });
            vi.stubGlobal("navigator", {
                serviceWorker: {
                    controller: null,
                    register,
                    getRegistration: vi.fn().mockResolvedValue(undefined),
                    addEventListener: vi.fn(),
                    ready: Promise.resolve({ update: vi.fn() }),
                },
            });
            vi.stubGlobal("window", {
                addEventListener: vi.fn(),
                isSecureContext: true,
            });

            const { ref } = await import("vue");
            const { watchAuthenticatedServiceWorkerRegistration } = await import(
                "../../pwa/auth-registration"
            );

            const canAccess = ref(false);
            const authStore = {
                canAccessProtectedRoute: () => canAccess.value,
            };

            watchAuthenticatedServiceWorkerRegistration(authStore);

            await Promise.resolve();
            expect(register).not.toHaveBeenCalled();

            canAccess.value = true;

            await vi.waitFor(() => {
                expect(register).toHaveBeenCalledWith(
                    APP_SERVICE_WORKER_SCRIPT_URL,
                    { scope: APP_SERVICE_WORKER_SCOPE },
                );
            });
        });
    });
});
