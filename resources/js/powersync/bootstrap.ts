import * as Sentry from "@sentry/vue";
import type { PowerSyncDatabase, WebPowerSyncDatabase, WebStreamingSyncImplementation } from "@powersync/web";
import { hasSignedOut, readSessionUserId } from "../store/auth-marker";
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
import { letGoOfSyncWhenTaken, takeSyncOnScreen } from "./sync-turn";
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
    recordConnectionFailure,
    recordSyncStatus,
    resetSyncFacts,
    trackBrowserOnline,
} from "./sync-health-state";
import { watchServerAnswer } from "./server-answer";
import { watchSyncFailures } from "./sync-failure-reports";
import { announceLostWrites } from "./lost-writes";
import { readLocalDataOwner, writeLocalDataOwner } from "./local-data-owner";
import { isMissingScriptError, needsPageLoad, openAppDatabase } from "./open-database";
import { eraseLocalData, watchErasures } from "./local-data-erasure";
import { followChangesOfOtherTabs, hasStoredTriggers } from "./other-tabs";
import { watchUploadNotices } from "./upload-notices";
import { watchUploadQueueBlock } from "./upload-queue-block";

/** The tables of `user_scope` in `deploy/config/powersync/sync-config.yaml`. */
const USER_SCOPE_COLLECTIONS = ["programs", "program_user"] as const;

let watchers: AbortController | null = null;
/** Set while the local data is open. */
let stopFollowingOtherTabs: (() => Promise<void>) | null = null;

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
        await eraseLocalData(db);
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
 * Never waited for: the local data is enough to work, and the connection may never come. Without a shared worker, as on
 * a phone, only one tab syncs: in another one, `connect()` may last until this tab comes on screen, or that one closes.
 *
 * The program is asked for as soon as PowerSync has its sync client, not when it is connected. Any sooner, PowerSync
 * would put the status without connection over the one that the client has just received, and the tab that syncs would
 * not hear of the program.
 */
async function connectToServer(
    db: PowerSyncDatabase,
    userId: string,
    closing: AbortSignal,
): Promise<void> {
    let stopListening: () => void = () => undefined;
    let hasLostTurnToSend = async (): Promise<boolean> => false;
    const clientCreated = new Promise<void>((resolve) => {
        // Its public type leaves this out.
        stopListening = (db as WebPowerSyncDatabase).connectionManager.registerListener({
            syncStreamCreated: (sync) => {
                if (hasStoredTriggers(db)) {
                    hasLostTurnToSend = letGoOfSyncWhenTaken(sync as WebStreamingSyncImplementation, runtimeState.DB_FILENAME, closing);
                }
                resolve();
            },
        });
    });
    const connecting = db.connect(
        createAppPowerSyncConnector(
            {
                ownerId: userId,
                require: () => requireSessionOf(userId),
                follow: () => useAuthStore().verifySession(),
            },
            closing,
            () => hasLostTurnToSend(),
        ),
    );

    await Promise.race([clientCreated, connecting]).finally(stopListening);

    if (!closing.aborted) {
        runtimeState.setSyncClientReady(true);
        await attachProgramScopeStreamSubscription();
    }
    await connecting;
}

/**
 * @returns connects, unless the last try still lasts. PowerSync does not try again by itself when `connect()` rejects:
 * the sync state then tells it, and `watchServerAnswer()` calls this again
 */
function createConnection(
    db: PowerSyncDatabase,
    userId: string,
    closing: AbortSignal,
): () => Promise<void> {
    let isTrying = false;

    return async () => {
        if (isTrying) {
            return;
        }

        isTrying = true;
        try {
            await connectToServer(db, userId, closing);
        } catch (error) {
            if (!closing.aborted) {
                console.error("PowerSync connection failed:", error);
                recordConnectionFailure(error);
            }
        } finally {
            isTrying = false;
        }
    };
}

/**
 * Opens the local data again after another tab erased it, if the same person is still signed in: this tab may have missed
 * that they signed out and in again. `followOtherTabs()` closes it, or opens it for the next person, in the other cases.
 */
async function openErasedDataAgain(db: PowerSyncDatabase): Promise<void> {
    const authStore = useAuthStore();
    await authStore.followOtherTabs();

    const userId = authStore.localUserId();
    if (
        runtimeState.powerSyncDbRef.value === db &&
        runtimeState.currentUserIdRef.value === userId &&
        readSessionUserId() === userId
    ) {
        await teardownAppPowerSync();
        await bootstrapAppPowerSync();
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

/** Unless someone signs in from another tab meanwhile: they have the data opened, and erased first if it is not theirs. */
async function eraseAfterSignOut(db: PowerSyncDatabase): Promise<void> {
    let isErased = false;
    await eraseLocalData(db, () => (isErased = hasSignedOut()));

    if (isErased && hasSignedOut()) {
        writeLocalDataOwner(null);
    }
}

async function closeAppPowerSync(clearLocalData: boolean): Promise<void> {
    runtimeState.hasBootstrappedCollection.value = false;
    runtimeState.initialUserScopeSyncComplete.value = false;
    resetProgramLoad();
    runtimeState.setSyncClientReady(false);
    runtimeState.currentUserIdRef.value = "";

    detachProgramScopeStream();

    runtimeState.powerSyncStatusUnsubscribe?.();
    runtimeState.setPowerSyncStatusUnsubscribe(null);

    watchers?.abort();
    watchers = null;

    const stopFollowing = stopFollowingOtherTabs;
    stopFollowingOtherTabs = null;

    const dbToClose = runtimeState.powerSyncDbRef.value;
    runtimeState.powerSyncDbRef.value = null;
    if (dbToClose) {
        try {
            await stopFollowing?.();
        } catch (stopError) {
            console.error("The changes of other tabs are still followed:", stopError);
        }
        if (clearLocalData) {
            try {
                await eraseAfterSignOut(dbToClose);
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
 * @param options.clearLocalData wipe synced rows and the unsent upload queue, unless someone has signed in since (used on logout).
 */
export function teardownAppPowerSync(
    options: { clearLocalData?: boolean } = {},
): Promise<void> {
    // A start asked for from now on must come after this teardown.
    pendingStart = null;

    const closing = runInTurn(() => closeAppPowerSync(options.clearLocalData === true));

    return options.clearLocalData === true ? closing.then(eraseOwedLocalData) : closing;
}

/** Past this, the erasure goes on without holding the sign-out or the start. */
export const ERASURE_PATIENCE_MS = 5_000;

/** The person signed out, and the local data still has an owner: a session that only expired leaves another mark. */
function isErasureOwed(): boolean {
    return hasSignedOut() && readLocalDataOwner() !== null;
}

/**
 * Erases what a sign-out left on the device: the database had not opened, the erasure failed, or the tab closed before
 * its end. Never rejects: the next start tries again.
 */
export async function eraseOwedLocalData(): Promise<void> {
    if (!isErasureOwed()) {
        return;
    }

    const erasure = runInTurn(async () => {
        if (!isErasureOwed()) {
            return;
        }

        const db = await openAppDatabase();
        try {
            await eraseAfterSignOut(db);
        } finally {
            await db.close();
        }
    }).catch((error: unknown) => {
        console.error("The local data of the last session is still on the device:", error);
    });

    let timeout: ReturnType<typeof setTimeout> | undefined;
    const patience = new Promise<void>((resolve) => {
        timeout = setTimeout(resolve, ERASURE_PATIENCE_MS);
    });
    await Promise.race([erasure, patience]);
    clearTimeout(timeout);
}

/**
 * How many writes wait on this device, even when nobody's data is open. Connects to nothing and shows nothing.
 */
export async function countUnsentWrites(): Promise<number> {
    if (readLocalDataOwner() === null) {
        return 0;
    }

    // Not in its turn: a start keeps it while it asks the server who is signed in.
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

    stopFollowingOtherTabs = followChangesOfOtherTabs(db);
    if (hasStoredTriggers(db)) {
        watchErasures(() => void openErasedDataAgain(db), watchers.signal);
        takeSyncOnScreen(runtimeState.DB_FILENAME, () => requestUpload(db), watchers.signal);
    }
    wirePowerSyncCollections(db);

    watchOutbox(db, watchers.signal);
    watchCreatedPrograms(db, watchers.signal);
    watchUploadNotices(db, watchers.signal);
    watchUploadQueueBlock(db, watchers.signal);
    const connect = createConnection(db, authenticatedUserId, watchers.signal);
    watchServerAnswer(() => requestUpload(db), () => void connect(), watchers.signal);
    watchSyncFailures(watchers.signal);

    await attachProgramScopeStreamSubscription();

    runtimeState.hasBootstrappedCollection.value = true;
    runtimeState.hasUnreadableRows.value = false;
    applyCurrentPowerSyncStatus(db);

    void connect();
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
    }
}

/**
 * Opens the local database for the signed-in user, and starts to connect it. Never rejects: a failure to open sets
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
