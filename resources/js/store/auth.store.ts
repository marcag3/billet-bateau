import { defineStore } from "pinia";
import {
    completeSetup as completeSetupRequest,
    fetchCurrentSession,
    fetchSetupStatus as fetchSetupStatusRequest,
    login as loginRequest,
    logout as logoutRequest,
} from "../models/auth.api";
import { translate } from "../utilities/i18n";
import { setActiveProgramId } from "../powersync/app-powersync.runtime";
import {
    bootstrapAppPowerSync,
    teardownAppPowerSync,
} from "../powersync/bootstrap";
import { readLocalDataOwner } from "../powersync/local-data-owner";
import { ServerUnreachableError } from "../services/http.client";

/** Holds the id of the last user who signed in on this device, until a sign-out or an expired session. */
const AUTH_MARKER_STORAGE_KEY = "app.hasAuthenticatedOnce";

/** Past this, the app starts with the local data and checks the session in the background. */
export const SESSION_TIMEOUT_MS = 5_000;

/** When nobody waits for the answer, or when there is no local data to open without it. */
const PATIENT_SESSION_TIMEOUT_MS = 30_000;

/** For the whole sign-out: past this, the person is told that it failed. */
export const SIGN_OUT_TIMEOUT_MS = 10_000;

let initialization: Promise<void> | null = null;
let revalidation: Promise<boolean> | null = null;

function readAuthMarker(): string | null {
    if (typeof window === "undefined") {
        return null;
    }

    return window.localStorage.getItem(AUTH_MARKER_STORAGE_KEY);
}

function persistAuthMarker(userId: string | null): void {
    if (typeof window === "undefined") {
        return;
    }

    if (userId === null) {
        window.localStorage.removeItem(AUTH_MARKER_STORAGE_KEY);
        return;
    }

    window.localStorage.setItem(AUTH_MARKER_STORAGE_KEY, userId);
}

/**
 * Whose local data may open without the server: its owner, only if they are also the last user who
 * signed in here and the server has not ended their session since.
 */
function readRememberedOwner(): string | null {
    const owner = readLocalDataOwner();

    return owner !== null && owner === readAuthMarker() ? owner : null;
}

export const useAuthStore = defineStore("auth", {
    state: () => ({
        isInitialized: false,
        isAuthenticated: false,
        hasAuthenticatedBefore: readAuthMarker() !== null,
        installRequired: null,
        user: null,
        /** Whose local data is open while the server has not confirmed the session. */
        offlineOwnerId: null as string | null,
        requiresReauthentication: false,
        authErrorMessage: "",
    }),
    actions: {
        markAuthenticated(user) {
            this.isAuthenticated = true;
            this.user = user;
            this.offlineOwnerId = null;
            this.hasAuthenticatedBefore = true;
            this.requiresReauthentication = false;
            this.authErrorMessage = "";

            persistAuthMarker(user?.id == null ? null : String(user.id));
        },
        markAuthExpired(message = translate("auth.sessionExpired")) {
            this.isAuthenticated = false;
            this.user = null;
            this.offlineOwnerId = null;
            this.requiresReauthentication = true;
            this.authErrorMessage = message;

            persistAuthMarker(null);
        },
        /** Several callers start the app at once: they share one check of the session. */
        async initialize() {
            if (this.isInitialized) {
                return;
            }

            initialization ??= this.checkSessionAtStart().finally(() => {
                initialization = null;
            });
            await initialization;
        },
        async checkSessionAtStart() {
            await this.refreshSession({
                allowOfflineFallback: true,
                silent: true,
            });

            if (this.offlineOwnerId !== null) {
                // Someone signed in here: the app is installed.
                this.installRequired = false;
            } else {
                try {
                    await this.fetchSetupStatus({ force: true });
                } catch (error) {
                    console.error(error);
                    this.installRequired = false;
                }
            }

            this.isInitialized = true;
        },
        async fetchSetupStatus({ force = false } = {}) {
            if (!force && this.installRequired !== null) {
                return this.installRequired;
            }

            this.installRequired = await fetchSetupStatusRequest({
                signal: AbortSignal.timeout(SESSION_TIMEOUT_MS),
            });
            return this.installRequired;
        },
        async refreshSession({
            allowOfflineFallback = false,
            markInitialized = false,
            silent = false,
        } = {}) {
            try {
                const session = await fetchCurrentSession({
                    signal: AbortSignal.timeout(
                        allowOfflineFallback && readRememberedOwner() !== null
                            ? SESSION_TIMEOUT_MS
                            : PATIENT_SESSION_TIMEOUT_MS,
                    ),
                });

                if (session.isAuthenticated) {
                    this.markAuthenticated(session.user);

                    return true;
                }

                persistAuthMarker(null);

                if (!silent) {
                    this.authErrorMessage = translate(
                        "auth.pleaseSignInContinue",
                    );
                }
            } catch (error) {
                if (
                    allowOfflineFallback &&
                    error instanceof ServerUnreachableError
                ) {
                    this.offlineOwnerId = readRememberedOwner();

                    if (this.canAccessProtectedRoute()) {
                        return true;
                    }
                }

                if (!silent) {
                    this.authErrorMessage =
                        error instanceof Error
                            ? error.message
                            : translate("auth.unableVerifySession");
                }
            } finally {
                if (markInitialized) {
                    this.isInitialized = true;
                }
            }

            this.isAuthenticated = false;
            this.user = null;
            this.offlineOwnerId = null;
            this.requiresReauthentication = false;

            return false;
        },
        async login({ email, password, remember = false }) {
            const user = await loginRequest({
                email,
                password,
                remember,
            });
            this.markAuthenticated(user);
        },
        async completeSetup({
            organizationName,
            email,
            password,
            passwordConfirmation,
        }) {
            await completeSetupRequest({
                organizationName,
                email,
                password,
                passwordConfirmation,
            });

            setActiveProgramId("");

            this.isAuthenticated = false;
            this.user = null;
            this.offlineOwnerId = null;
            this.hasAuthenticatedBefore = false;
            this.requiresReauthentication = false;
            this.authErrorMessage = "";
            this.installRequired = false;

            persistAuthMarker(null);
        },
        /** Rejects when the server did not confirm: the person then stays signed in, with their local data. */
        async logout() {
            try {
                await logoutRequest({
                    signal: AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS),
                });
            } catch (error) {
                // The server may have closed the session without its answer reaching us.
                void this.revalidateAfterReconnect();

                throw error;
            }

            // Before the teardown: changing page meanwhile must not open the local data again.
            this.isAuthenticated = false;
            this.user = null;
            this.offlineOwnerId = null;
            this.hasAuthenticatedBefore = false;
            this.requiresReauthentication = false;
            this.authErrorMessage = "";

            persistAuthMarker(null);

            setActiveProgramId("");
            await teardownAppPowerSync({ clearLocalData: true });
        },
        async revalidateAfterReconnect() {
            if (!this.hasAuthenticatedBefore) {
                return true;
            }

            try {
                return await this.verifySession();
            } catch (error) {
                // No answer about the session: whoever works on this device carries on.
                if (!(error instanceof ServerUnreachableError)) {
                    console.error(error);
                }

                return false;
            }
        },
        /**
         * Asks the server again who is signed in, and follows its answer. Rejects when it gives none.
         */
        verifySession() {
            revalidation ??= this.followServerSession().finally(() => {
                revalidation = null;
            });

            return revalidation;
        },
        async followServerSession() {
            const previousUserId = this.localUserId();
            const session = await fetchCurrentSession({
                signal: AbortSignal.timeout(PATIENT_SESSION_TIMEOUT_MS),
            });

            if (this.localUserId() !== previousUserId) {
                // Someone signed in or out meanwhile: this answer is about the session before.
                return this.isAuthenticated;
            }

            if (!session.isAuthenticated) {
                this.markAuthExpired();

                return false;
            }

            this.markAuthenticated(session.user);

            if (this.localUserId() !== previousUserId) {
                void bootstrapAppPowerSync();
            }

            return true;
        },
        /** Whose local data the app may open: the signed-in user, or the remembered one while the server is out of reach. */
        localUserId(): string | null {
            return this.user?.id == null
                ? this.offlineOwnerId
                : String(this.user.id);
        },
        canAccessProtectedRoute() {
            if (this.isAuthenticated || this.offlineOwnerId !== null) {
                return true;
            }

            return !navigator.onLine && this.hasAuthenticatedBefore;
        },
        clearReauthenticationPrompt() {
            this.requiresReauthentication = false;
            this.authErrorMessage = "";
        },
    },
});
