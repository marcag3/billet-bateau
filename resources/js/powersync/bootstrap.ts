import * as Sentry from "@sentry/vue";
import type { PowerSyncDatabase } from "@powersync/web";
import { fetchCurrentSession } from "../models/auth.api";
import { useAuthStore } from "../store/auth.store";
import { createAppPowerSyncConnector } from "../services/powersync.connector";
import { wirePowerSyncCollections } from "./collections.registry";
import {
    formatPowerSyncUploadError,
    refreshOutboxSnapshot,
    resolveOutboxCommitError,
} from "./outbox";
import {
    attachProgramScopeStreamSubscription,
    attachUserScopeStream,
    detachAllPowerSyncStreams,
} from "./streams";
import type { SyncStatus } from "@powersync/common";
import * as runtimeState from "./powersync-runtime-state";
import { isProgramScopePrioritySynced } from "./program-scope-sync-status";
import { isUserScopePrioritySynced } from "./user-scope-sync-status";
import {
    applySyncHealthFromStatus,
    markSyncHealthUnavailable,
    publishSyncHealthSnapshot,
    resetSyncHealthSnapshot,
    trackBrowserOnlineForSyncHealth,
} from "./sync-health-state";
import { logSyncStatusErrors } from "./powersync-sync-error-logger";
import { openAppDatabase } from "./open-database";
import { watchUploadNotices } from "./upload-notices";
import { watchUploadQueueBlock } from "./upload-queue-block";

const LOCAL_DATA_OWNER_STORAGE_KEY = "billbateau.powersync.owner";

let uploadWatchers: AbortController | null = null;

/** Starts and teardowns run one at a time, in the order they were asked for. */
let lifecycle: Promise<void> = Promise.resolve();

/** The last start asked for, until it settles or a teardown is asked for. */
let pendingStart: { userId: string | null; promise: Promise<void> } | null =
    null;

function runInTurn(task: () => Promise<void>): Promise<void> {
    const turn = lifecycle.then(task);
    lifecycle = turn.catch(() => undefined);

    return turn;
}

function readLocalDataOwner(): string | null {
    try {
        return window.localStorage.getItem(LOCAL_DATA_OWNER_STORAGE_KEY);
    } catch {
        return null;
    }
}

function writeLocalDataOwner(userId: string | null): void {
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

/**
 * The local database file is shared by every account on this browser. When it holds another
 * user's rows (or their unsent upload queue), wipe it before this user connects.
 */
async function clearLocalDataOwnedByAnotherUser(
    db: PowerSyncDatabase,
    authenticatedUserId: string,
): Promise<void> {
    const owner = readLocalDataOwner();
    if (owner !== null && owner !== authenticatedUserId) {
        await db.disconnectAndClear();
    }
    writeLocalDataOwner(authenticatedUserId);
}

async function resolveAuthenticatedUserId(): Promise<string> {
    const authStore = useAuthStore();
    const existing = authStore.user?.id;
    if (existing !== undefined && existing !== null) {
        return String(existing);
    }

    const session = await fetchCurrentSession();
    const u = session.user as { id?: string | number } | null | undefined;
    if (
        !session.isAuthenticated ||
        u == null ||
        u.id === undefined ||
        u.id === null
    ) {
        throw new Error("Missing authenticated user id.");
    }

    return String(u.id);
}

function applyReadinessFromStatus(status: SyncStatus): void {
    if (isUserScopePrioritySynced(status)) {
        runtimeState.initialUserScopeSyncComplete.value = true;
    }
    if (isProgramScopePrioritySynced(status)) {
        runtimeState.initialProgramScopeSyncComplete.value = true;
    }
}

function handlePowerSyncStatusChanged(status: SyncStatus): void {
    applySyncHealthFromStatus(status);
    applyReadinessFromStatus(status);
    logSyncStatusErrors(status);

    const uploadError = status.uploadError;
    const formatted = formatPowerSyncUploadError(uploadError);
    runtimeState.outboxCommitError.value = resolveOutboxCommitError(
        uploadError,
        formatted,
    );
    void refreshOutboxSnapshot();
}

function applyCurrentPowerSyncStatus(db: PowerSyncDatabase): void {
    handlePowerSyncStatusChanged(db.currentStatus);
}

async function closeAppPowerSync(clearLocalData: boolean): Promise<void> {
    runtimeState.hasBootstrappedCollection.value = false;
    runtimeState.initialUserScopeSyncComplete.value = false;
    runtimeState.initialProgramScopeSyncComplete.value = false;
    runtimeState.setPowerSyncConnectorConnected(false);
    runtimeState.currentUserIdRef.value = "";

    detachAllPowerSyncStreams();

    runtimeState.powerSyncStatusUnsubscribe?.();
    runtimeState.setPowerSyncStatusUnsubscribe(null);

    uploadWatchers?.abort();
    uploadWatchers = null;

    const dbToClose = runtimeState.powerSyncDbRef.value;
    runtimeState.powerSyncDbRef.value = null;
    if (dbToClose) {
        if (clearLocalData) {
            try {
                await dbToClose.disconnectAndClear();
                writeLocalDataOwner(null);
            } catch (clearError) {
                console.error("PowerSync clear failed during teardown:", clearError);
            }
        }
        try {
            await dbToClose.close();
        } catch (closeError) {
            console.error("PowerSync close failed during teardown:", closeError);
        }
    }

    for (const ref of Object.values(runtimeState.collectionRefs)) {
        ref.value = null;
    }

    runtimeState.persistenceUnavailable.value = false;
    runtimeState.errorMessage.value = "";
    runtimeState.outboxCommitError.value = "";
    runtimeState.outboxPendingCount.value = 0;
    resetSyncHealthSnapshot();
}

/**
 * Closes the local database, once a start in progress has settled.
 *
 * @param options.clearLocalData wipe synced rows and the unsent upload queue (used on logout).
 */
export function teardownAppPowerSync(
    options: { clearLocalData?: boolean } = {},
): Promise<void> {
    // A start asked for from now on must come after this teardown.
    pendingStart = null;

    return runInTurn(() => closeAppPowerSync(options.clearLocalData === true));
}

async function openAppPowerSync(authenticatedUserId: string): Promise<void> {
    const db = await openAppDatabase();
    runtimeState.powerSyncDbRef.value = db;

    await clearLocalDataOwnedByAnotherUser(db, authenticatedUserId);

    runtimeState.currentUserIdRef.value = authenticatedUserId;

    runtimeState.setPowerSyncStatusUnsubscribe(
        db.registerListener({
            statusChanged: handlePowerSyncStatusChanged,
        }),
    );

    wirePowerSyncCollections(db);

    uploadWatchers = new AbortController();
    watchUploadNotices(db, uploadWatchers.signal);
    watchUploadQueueBlock(db, uploadWatchers.signal);

    const connector = createAppPowerSyncConnector();

    await db.connect(connector);

    await attachUserScopeStream(db);

    applyCurrentPowerSyncStatus(db);

    runtimeState.setPowerSyncConnectorConnected(true);

    attachProgramScopeStreamSubscription();

    runtimeState.hasBootstrappedCollection.value = true;
    runtimeState.errorMessage.value = "";
    publishSyncHealthSnapshot();
    applyCurrentPowerSyncStatus(db);
    await refreshOutboxSnapshot();
}

async function startAppPowerSync(): Promise<void> {
    runtimeState.persistenceUnavailable.value = false;
    runtimeState.errorMessage.value = "";
    publishSyncHealthSnapshot();

    try {
        const authenticatedUserId = await resolveAuthenticatedUserId();

        if (
            runtimeState.hasBootstrappedCollection.value &&
            runtimeState.powerSyncDbRef.value &&
            runtimeState.currentUserIdRef.value === authenticatedUserId
        ) {
            applyCurrentPowerSyncStatus(runtimeState.powerSyncDbRef.value);
            return;
        }

        await closeAppPowerSync(false);
        await openAppPowerSync(authenticatedUserId);
    } catch (error) {
        console.error("PowerSync bootstrap failed:", error);
        Sentry.captureException(error);

        // Closes what was opened, without touching the rows nor the unsent writes.
        await closeAppPowerSync(false);
        runtimeState.persistenceUnavailable.value = true;
        runtimeState.errorMessage.value =
            error instanceof Error
                ? error.message
                : runtimeState.loadFailedMessage;
        markSyncHealthUnavailable(runtimeState.errorMessage.value);
    } finally {
        runtimeState.isLoading.value = false;
    }
}

/**
 * Opens the local database and connects it for the signed-in user. Never rejects: a failure sets
 * `persistenceUnavailable`, and calling this again retries.
 */
export function bootstrapAppPowerSync(): Promise<void> {
    trackBrowserOnlineForSyncHealth();

    const signedInUserId = useAuthStore().user?.id;
    const userId = signedInUserId == null ? null : String(signedInUserId);

    // Several callers start the app at once. Only a start for another account is worth another turn.
    if (pendingStart !== null && pendingStart.userId === userId) {
        return pendingStart.promise;
    }

    const promise = runInTurn(startAppPowerSync).finally(() => {
        if (pendingStart?.promise === promise) {
            pendingStart = null;
        }
    });
    pendingStart = { userId, promise };

    return promise;
}
