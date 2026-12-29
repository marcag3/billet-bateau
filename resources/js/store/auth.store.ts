import { defineStore } from "pinia";
import {
    completeSetup as completeSetupRequest,
    fetchCurrentSession,
    fetchSetupStatus as fetchSetupStatusRequest,
    login as loginRequest,
    logout as logoutRequest,
} from "../models/auth.api";
import type { AuthUser } from "../models/profile.api";
import {
    bootstrapAppPowerSync,
    eraseOwedLocalData,
    teardownAppPowerSync,
} from "../powersync/bootstrap";
import { readLocalDataOwner } from "../powersync/local-data-owner";
import {
    askUntilSessionStays,
    isServerUnreachable,
    OTHER_OWNER_STATUS,
    requestErrorStatus,
    SessionChangedError,
} from "../services/http.client";
import { readDeviceValue } from "../utilities/device-storage";
import {
    hasSignedOut,
    persistAuthMarker,
    readAuthMarker,
    readSessionChange,
    readSessionUserId,
    recordExpiredSession,
    recordSessionChange,
    recordSignOut,
} from "./auth-marker";
import {
    forgetSessionConfirmation,
    recordSessionConfirmation,
    SESSION_CONFIRMATION_STORAGE_KEY,
    SESSION_LIMIT_MS,
    SESSION_RECHECK_MS,
    SESSION_WARNING_MS,
    timeSinceSessionConfirmation,
} from "./session-confirmation";

/** Past this, the app starts with the local data and checks the session in the background. */
export const SESSION_TIMEOUT_MS = 5_000;

/** When nobody waits for the answer, or when there is no local data to open without it. */
const PATIENT_SESSION_TIMEOUT_MS = 30_000;

/** For the whole sign-out: past this, the person is told that it failed. */
export const SIGN_OUT_TIMEOUT_MS = 10_000;

let initialization: Promise<void> | null = null;
let revalidation: Promise<boolean> | null = null;
let sessionLimitCheck: Promise<void> | null = null;

/**
 * Asks the server who is signed in. Asks again when someone signed in or out in another tab meanwhile: the answer was
 * about the session before. Rejects without an answer within the time given.
 */
async function askWhoIsSignedIn(
    timeoutMs: number,
): ReturnType<typeof fetchCurrentSession> {
    const signal = AbortSignal.timeout(timeoutMs);
    const readConfirmation = () =>
        readDeviceValue(SESSION_CONFIRMATION_STORAGE_KEY);

    for (;;) {
        const marker = readAuthMarker();
        const confirmation = readConfirmation();
        const session = await askUntilSessionStays(() =>
            fetchCurrentSession({ signal }),
        );

        // The same person may have signed out and in again: a refusal is then older than their last confirmation.
        const isOutdated =
            readAuthMarker() !== marker ||
            (!session.isAuthenticated && readConfirmation() !== confirmation);

        if (!isOutdated) {
            return session;
        }
    }
}

/**
 * Whose local data may open without the server: its owner, only if they are also the last user who
 * signed in here and the server has not ended their session since.
 */
function readRememberedOwner(): string | null {
    const owner = readLocalDataOwner();

    return owner !== null && owner === readSessionUserId() ? owner : null;
}

export const useAuthStore = defineStore("auth", {
    state: () => ({
        isInitialized: false,
        isAuthenticated: false,
        hasAuthenticatedBefore: readSessionUserId() !== null,
        installRequired: null as boolean | null,
        user: null as AuthUser | null,
        /** Whose local data is open while the server has not confirmed the session. */
        offlineOwnerId: null as string | null,
        requiresReauthentication: false,
        /** The server has not confirmed the session for too long: the local data stays closed until it does. */
        isPastSessionLimit: false,
        /** When the local data closes without the server (ms), once it is close enough to tell. */
        sessionDeadline: null as number | null,
        /**
         * This tab closed because, in another one, the person signed out or someone else signed in: the mark says which. It
         * opens again once the server says who is signed in.
         */
        isClosedByOtherTab: false,
    }),
    actions: {
        /**
         * The server said who is signed in. The answer to a change of the account does not say it: it may come after
         * someone else signed in. See `updateAccount()`.
         */
        markAuthenticated(user, { hasJustSignedIn = false } = {}) {
            this.isAuthenticated = true;
            this.user = user;
            this.offlineOwnerId = null;
            this.hasAuthenticatedBefore = true;
            this.requiresReauthentication = false;
            this.isPastSessionLimit = false;
            this.sessionDeadline = null;
            this.isClosedByOtherTab = false;

            const userId = user?.id == null ? null : String(user.id);
            const isSessionNew = hasJustSignedIn || readAuthMarker() !== userId;
            persistAuthMarker(userId);
            if (isSessionNew) {
                recordSessionChange();
            }
            if (userId !== null) {
                recordSessionConfirmation(userId);
            }
        },
        /** The account as the server just saved it, unless this tab belongs to someone else since. */
        updateAccount(account: AuthUser) {
            if (this.user?.id === account.id) {
                this.user = account;
            }
        },
        markAuthExpired() {
            if (hasSignedOut()) {
                this.followSignOut();

                return;
            }

            this.isAuthenticated = false;
            this.user = null;
            this.offlineOwnerId = null;
            // Past the limit, the sign-in page already asks.
            this.requiresReauthentication = !this.isPastSessionLimit;

            recordExpiredSession();
        },
        /** The server refused a request that left before this tab heard, perhaps, of a sign-in or a sign-out elsewhere. */
        async followRefusal() {
            const userId = this.localUserId();

            if (userId !== null && userId !== readSessionUserId()) {
                await this.followOtherTabs();

                return;
            }

            this.markAuthExpired();
        },
        /** Nobody is signed in any more, and this tab has nothing left to open. */
        forgetSession() {
            this.isAuthenticated = false;
            this.user = null;
            this.offlineOwnerId = null;
            this.hasAuthenticatedBefore = false;
            this.requiresReauthentication = false;
            this.isPastSessionLimit = false;
            this.sessionDeadline = null;
            this.isClosedByOtherTab = false;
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
            // First: whoever signs in next, or the same person again, must not find what the sign-out left.
            await eraseOwedLocalData();
            await this.refreshSession({ allowOfflineFallback: true });

            if (this.offlineOwnerId !== null || this.isPastSessionLimit) {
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
        } = {}) {
            try {
                const session = await askWhoIsSignedIn(
                    allowOfflineFallback && readRememberedOwner() !== null
                        ? SESSION_TIMEOUT_MS
                        : PATIENT_SESSION_TIMEOUT_MS,
                );

                if (session.isAuthenticated) {
                    this.markAuthenticated(session.user);

                    return true;
                }

                recordExpiredSession();
                this.followSignOut();
            } catch (error) {
                if (
                    allowOfflineFallback &&
                    isServerUnreachable(error)
                ) {
                    this.followSessionTime(readSessionUserId());
                    this.offlineOwnerId = this.isPastSessionLimit
                        ? null
                        : readRememberedOwner();

                    if (this.canAccessProtectedRoute()) {
                        return true;
                    }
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
            this.sessionDeadline = null;

            return false;
        },
        async login({ email, password, remember = false }) {
            const previousUserId = this.localUserId();
            const user = await loginRequest({
                email,
                password,
                remember,
            });
            this.markAuthenticated(user, { hasJustSignedIn: true });

            if (this.localUserId() !== previousUserId) {
                // Without waiting for the next page: the person may have left the sign-in page, which opens it.
                void bootstrapAppPowerSync();
            }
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

            this.forgetSession();
            this.installRequired = false;

            persistAuthMarker(null);
            forgetSessionConfirmation();
        },
        /**
         * Resolves once the person is signed out, or once this tab left them: someone signed in from another tab
         * meanwhile, and the session and the local data are theirs. Rejects otherwise: they stay signed in, with their
         * local data.
         */
        async logout() {
            const userId = this.localUserId();
            const change = readSessionChange();

            try {
                await logoutRequest({
                    signal: AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS),
                });
            } catch (error) {
                if (
                    readSessionChange() !== change ||
                    requestErrorStatus(error) === OTHER_OWNER_STATUS
                ) {
                    await this.leaveChangedSession(userId);

                    return;
                }

                // The server may have closed the session without its answer reaching us.
                void this.revalidateAfterReconnect();

                throw error;
            }

            if (readSessionChange() !== change) {
                await this.leaveChangedSession(userId);

                return;
            }

            await this.finishSignOut();
        },
        async finishSignOut() {
            // Before the teardown: changing page meanwhile must not open the local data again.
            this.forgetSession();

            recordSignOut();
            forgetSessionConfirmation();

            await teardownAppPowerSync({ clearLocalData: true });
        },
        /** Someone, perhaps a guest, signed in or out from another tab while this one was signing out: see `logout()`. */
        async leaveChangedSession(leavingUserId: string | null) {
            if (!hasSignedOut()) {
                try {
                    await this.verifySession();
                } catch (error) {
                    const nextUserId = readSessionUserId();

                    // The server told the other tab who is signed in.
                    if (nextUserId === null || nextUserId === leavingUserId) {
                        throw error;
                    }
                }
            }

            if (hasSignedOut()) {
                // The other tab erases the local data.
                this.followSignOut();
            } else if (readSessionUserId() === null) {
                await this.finishSignOut();
            } else if (readSessionUserId() === leavingUserId) {
                throw new SessionChangedError();
            } else if (this.localUserId() === leavingUserId) {
                this.closeTab();
            }
        },
        async revalidateAfterReconnect() {
            if (!this.hasAuthenticatedBefore) {
                return true;
            }

            try {
                return await this.verifySession();
            } catch (error) {
                // No answer about the session: whoever works on this device carries on.
                if (!isServerUnreachable(error)) {
                    console.error(error);
                }

                return false;
            }
        },
        /**
         * Asks the server again who is signed in, and follows its answer. Rejects when it gives none.
         */
        verifySession(): Promise<boolean> {
            return (revalidation ??= this.followServerSession().finally(() => {
                revalidation = null;
            }));
        },
        async followServerSession() {
            const previousUserId = this.localUserId();
            const session = await askWhoIsSignedIn(PATIENT_SESSION_TIMEOUT_MS);

            if (this.localUserId() !== previousUserId) {
                // Someone signed in or out in this tab meanwhile.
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
        /**
         * Another tab signed in or out, or learned that the session expired: the browser has one session for all
         * of them. Asks the server nothing while this tab agrees with the mark.
         */
        async followOtherTabs() {
            if (hasSignedOut()) {
                this.followSignOut();

                return;
            }

            const userId = this.localUserId();
            const sessionUserId = readSessionUserId();

            if (
                sessionUserId === userId ||
                (userId === null &&
                    !this.requiresReauthentication &&
                    !this.isClosedByOtherTab)
            ) {
                return;
            }

            if (sessionUserId !== null) {
                // Until the server says who is signed in, nothing leaves under the name of someone else.
                this.isAuthenticated = false;
                this.user = null;
                this.offlineOwnerId = userId;
            }

            try {
                await this.verifySession();
            } catch {
                // The server answered the other tab.
                if (readSessionUserId() === null) {
                    this.markAuthExpired();
                }
            }
        },
        /**
         * Closes this tab if the person signed out in another one. That tab erases the local data: from here, it
         * could be those of the next person.
         */
        followSignOut() {
            if (!hasSignedOut() || !this.hasAuthenticatedBefore) {
                return;
            }

            this.closeTab();
        },
        /** Erases nothing. The tab opens again once someone is signed in. */
        closeTab() {
            this.forgetSession();
            this.isClosedByOtherTab = true;

            // Not awaited: it waits for the exchange with the server, which may be what noticed the sign-out.
            void teardownAppPowerSync();
        },
        /** Whose local data the app may open: the signed-in user, or the remembered one while the server is out of reach. */
        localUserId(): string | null {
            return this.user?.id == null
                ? this.offlineOwnerId
                : String(this.user.id);
        },
        /** Updates the deadline and the limit from the time since the last confirmation. */
        followSessionTime(userId: string | null) {
            const elapsedMs =
                userId === null ? 0 : timeSinceSessionConfirmation(userId);

            this.isPastSessionLimit = elapsedMs >= SESSION_LIMIT_MS;
            this.sessionDeadline =
                elapsedMs >= SESSION_WARNING_MS && !this.isPastSessionLimit
                    ? Date.now() + SESSION_LIMIT_MS - elapsedMs
                    : null;
        },
        /**
         * To call from time to time while the app is open. Asks the server to confirm the session when it was
         * long ago, and closes the local data past the limit. Nothing is erased.
         */
        checkSessionLimit(): Promise<void> {
            return (sessionLimitCheck ??= this.enforceSessionLimit().finally(() => {
                sessionLimitCheck = null;
            }));
        },
        async enforceSessionLimit() {
            if (this.isPastSessionLimit) {
                if (navigator.onLine) {
                    await this.revalidateAfterReconnect();
                }

                return;
            }

            const userId = this.openDataUserId();
            if (userId === null) {
                return;
            }

            if (
                timeSinceSessionConfirmation(userId) >= SESSION_RECHECK_MS &&
                navigator.onLine
            ) {
                await this.revalidateWithin(SESSION_TIMEOUT_MS);
            }

            this.followSessionTime(this.openDataUserId());

            if (this.isPastSessionLimit) {
                this.isAuthenticated = false;
                this.user = null;
                this.offlineOwnerId = null;
                this.requiresReauthentication = false;

                await teardownAppPowerSync();
            }
        },
        /** The answer may still arrive after this: it then counts for the next check. */
        async revalidateWithin(patienceMs: number) {
            let timeout: ReturnType<typeof setTimeout> | undefined;

            await Promise.race([
                this.revalidateAfterReconnect(),
                new Promise<void>((resolve) => {
                    timeout = setTimeout(resolve, patienceMs);
                }),
            ]);
            clearTimeout(timeout);
        },
        /** Whose local data is on screen: an expired session leaves it open. */
        openDataUserId(): string | null {
            return (
                this.localUserId() ??
                (this.requiresReauthentication ? readLocalDataOwner() : null)
            );
        },
        canAccessProtectedRoute() {
            if (this.isPastSessionLimit) {
                return false;
            }

            if (this.isAuthenticated || this.offlineOwnerId !== null) {
                return true;
            }

            return !navigator.onLine && this.hasAuthenticatedBefore;
        },
    },
});
