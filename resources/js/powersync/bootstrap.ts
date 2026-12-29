import * as Sentry from "@sentry/vue";
import type { PowerSyncDatabase } from "@powersync/web";
import { useAuthStore } from "../store/auth.store";
import {
    createAppPowerSyncConnector,
    otherOwnerError,
} from "../services/powersync.connector";
import { isServerUnreachable } from "../services/http.client";
import { wirePowerSyncCollections } from "./collections.registry";
import { requestUpload, watchOutbox } from "./outbox";
import {
    attachProgramScopeStreamSubscription,
    detachProgramScopeStream,
} from "./streams";
import type { SyncStatus } from "@powersync/common";
import * as runtimeState from "./powersync-runtime-state";
import { watchDatabaseSilence } from "./database-silence";
import { failedLists } from "./failed-lists";
import {
    applyProgramLoadFromStatus,
    resetProgramLoad,
} from "./program-load-state";
import { watchCreatedPrograms } from "./created-programs";
import { waitForReceivedRows } from "./received-rows";
import { isUserScopePrioritySynced } from "./user-scope-sync-status";
import {
    recordSyncStatus,
    resetSyncFacts,
    trackBrowserOnline,
} from "./sync-health-state";
import { watchServerAnswer } from "./server-answer";
import { watchSyncFailures } from "./sync-failure-reports";
import { announceLostWrites } from "./lost-writes";
import { readLocalDataOwner, writeLocalDataOwner } from "./local-data-owner";
import { isMissingScriptError, needsPageLoad, openAppDatabase } from "./open-database";
import { watchUploadNotices } from "./upload-notices";
import { watchUploadQueueBlock } from "./upload-queue-block";

/** Past this, the start stops waiting for the connection: PowerSync keeps trying in the background. */
const CONNECT_TIMEOUT_MS = 10_000;

/** The tables of `user_scope` in `deploy/config/powersync/sync-config.yaml`. */
const USER_SCOPE_COLLECTIONS = ["programs", "program_user"] as const;

let watchers: AbortController | null = null;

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
        const { count } = await db.getUploadQueueStats();
        await db.disconnectAndClear();
        announceLostWrites(count);
    }
    writeLocalDataOwner(authenticatedUserId);
}

async function resolveAuthenticatedUserId(): Promise<string> {
    const authStore = useAuthStore();

    if (authStore.localUserId() === null) {
        await authStore.verifySession();
    }

    const userId = authStore.localUserId();
    if (userId === null) {
        throw new Error("Missing authenticated user id.");
    }

    return userId;
}

/**
 * Nothing goes to or comes from the server unless the session belongs to the user whose data is open.
 * After a start without the server, this is what checks the session: PowerSync calls it on each attempt. It also reads
 * who signed in last on the device, as a tab that slept may have missed a change of person.
 */
async function requireSessionOf(userId: string): Promise<void> {
    const authStore = useAuthStore();

    await authStore.followOtherTabs();

    if (
        authStore.offlineOwnerId !== null ||
        authStore.requiresReauthentication
    ) {
        await authStore.verifySession();
    }

    if (!authStore.isAuthenticated || authStore.localUserId() !== userId) {
        throw otherOwnerError();
    }
}

/**
 * Connects without holding the start for longer than needed: the local data is usable before.
 */
async function connectToServer(
    db: PowerSyncDatabase,
    userId: string,
    closing: AbortSignal,
): Promise<void> {
    const connecting = db.connect(
        createAppPowerSyncConnector(
            {
                ownerId: userId,
                require: () => requireSessionOf(userId),
                follow: () => useAuthStore().verifySession(),
            },
            closing,
        ),
    );

    if (useAuthStore().offlineOwnerId !== null) {
        connecting.catch((error: unknown) => {
            console.error("PowerSync connection failed:", error);
            Sentry.captureException(error);
        });

        return;
    }

    let timeout: ReturnType<typeof setTimeout> | undefined;
    const patience = new Promise<void>((resolve) => {
        timeout = setTimeout(resolve, CONNECT_TIMEOUT_MS);
    });

    try {
        await Promise.race([connecting, patience]);
    } finally {
        clearTimeout(timeout);
    }
}

async function showProgramsOnceRead(db: PowerSyncDatabase): Promise<void> {
    await waitForReceivedRows(db, USER_SCOPE_COLLECTIONS);

    // The user may have signed out in the meantime.
    if (runtimeState.powerSyncDbRef.value === db) {
        runtimeState.initialUserScopeSyncComplete.value = true;
    }
}

function applyReadinessFromStatus(status: SyncStatus): void {
    const db = runtimeState.powerSyncDbRef.value;

    if (
        db !== null &&
        !runtimeState.initialUserScopeSyncComplete.value &&
        isUserScopePrioritySynced(status)
    ) {
        void showProgramsOnceRead(db);
    }
    applyProgramLoadFromStatus(status);
}

function handlePowerSyncStatusChanged(status: SyncStatus): void {
    recordSyncStatus(status);
    applyReadinessFromStatus(status);
}

function applyCurrentPowerSyncStatus(db: PowerSyncDatabase): void {
    handlePowerSyncStatusChanged(db.currentStatus);
}

async function closeAppPowerSync(clearLocalData: boolean): Promise<void> {
    runtimeState.hasBootstrappedCollection.value = false;
    runtimeState.initialUserScopeSyncComplete.value = false;
    resetProgramLoad();
    runtimeState.setPowerSyncConnectorConnected(false);
    runtimeState.currentUserIdRef.value = "";

    detachProgramScopeStream();

    runtimeState.powerSyncStatusUnsubscribe?.();
    runtimeState.setPowerSyncStatusUnsubscribe(null);

    watchers?.abort();
    watchers = null;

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
    failedLists.value = new Set();

    runtimeState.persistenceUnavailable.value = false;
    runtimeState.isStartScriptMissing.value = false;
    runtimeState.hasUnreadableRows.value = false;
    resetSyncFacts();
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

/**
 * How many writes wait on this device, even when nobody's data is open. Connects to nothing and shows nothing.
 */
export async function countUnsentWrites(): Promise<number> {
    if (readLocalDataOwner() === null) {
        return 0;
    }

    // Not in its turn: a start keeps it until the connection, which may never come.
    const openDatabase = runtimeState.powerSyncDbRef.value;
    if (openDatabase !== null) {
        return (await openDatabase.getUploadQueueStats()).count;
    }

    let unsentCount = 0;

    await runInTurn(async () => {
        const startedDatabase = runtimeState.powerSyncDbRef.value;
        const db = startedDatabase ?? (await openAppDatabase());

        try {
            unsentCount = (await db.getUploadQueueStats()).count;
        } finally {
            if (startedDatabase === null) {
                await db.close();
            }
        }
    });

    return unsentCount;
}

async function openAppPowerSync(authenticatedUserId: string): Promise<void> {
    const db = await openAppDatabase();
    runtimeState.powerSyncDbRef.value = db;
    watchers = new AbortController();
    watchDatabaseSilence(db, watchers.signal);

    await clearLocalDataOwnedByAnotherUser(db, authenticatedUserId);

    runtimeState.currentUserIdRef.value = authenticatedUserId;
    // Received during an earlier start: the list shows at once, even without the server.
    runtimeState.initialUserScopeSyncComplete.value = isUserScopePrioritySynced(
        db.currentStatus,
    );

    runtimeState.setPowerSyncStatusUnsubscribe(
        db.registerListener({
            statusChanged: handlePowerSyncStatusChanged,
        }),
    );

    wirePowerSyncCollections(db);

    watchOutbox(db, watchers.signal);
    watchCreatedPrograms(db, watchers.signal);
    watchUploadNotices(db, watchers.signal);
    watchUploadQueueBlock(db, watchers.signal);
    watchServerAnswer(() => requestUpload(db), watchers.signal);
    watchSyncFailures(watchers.signal);

    await connectToServer(db, authenticatedUserId, watchers.signal);

    applyCurrentPowerSyncStatus(db);

    runtimeState.setPowerSyncConnectorConnected(true);

    await attachProgramScopeStreamSubscription();

    runtimeState.hasBootstrappedCollection.value = true;
    runtimeState.hasUnreadableRows.value = false;
    applyCurrentPowerSyncStatus(db);
}

async function startAppPowerSync(): Promise<void> {
    runtimeState.persistenceUnavailable.value = false;
    runtimeState.isStartScriptMissing.value = false;
    runtimeState.hasUnreadableRows.value = false;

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
        // `openAppDatabase()` reports a missing script.
        if (!isServerUnreachable(error) && !isMissingScriptError(error)) {
            Sentry.captureException(error);
        }

        // Closes what was opened, without touching the rows nor the unsent writes.
        await closeAppPowerSync(false);
        runtimeState.persistenceUnavailable.value = true;
        runtimeState.isStartScriptMissing.value = needsPageLoad(error);
    } finally {
        runtimeState.isLoading.value = false;
    }
}

/**
 * Opens the local database and connects it for the signed-in user. Never rejects: a failure sets
 * `persistenceUnavailable`, and calling this again retries.
 */
export function bootstrapAppPowerSync(): Promise<void> {
    trackBrowserOnline();

    const userId = useAuthStore().localUserId();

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
