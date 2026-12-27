import type { SyncStatus } from "@powersync/common";
import type { PowerSyncDatabase } from "@powersync/web";
import { computed, shallowRef } from "vue";
import {
    activeProgramIdRef,
    collectionRefs,
    powerSyncDbRef,
} from "./powersync-runtime-state";

export const PROGRAM_SCOPE_STREAM = "program_scope";

const ROWS_CHECK_INTERVAL_MS = 15;

/** Past this, the program opens anyway: a table that cannot be read must not hide the others. */
const ROWS_PATIENCE_MS = 5_000;

/**
 * - `checking`: the device has not answered yet, for a moment only.
 * - `missing`: the data of the program never arrived here. An empty list then proves nothing.
 * - `loaded`: they are here, maybe old. An empty list is really empty.
 */
export type ProgramLoadState = "checking" | "missing" | "loaded";

const lastAnswer = shallowRef<{ programId: string; isLoaded: boolean } | null>(
    null,
);

/** Whether the data of the open program are on this device. `loaded` when no program is open. */
export const programLoadState = computed((): ProgramLoadState => {
    const programId = activeProgramIdRef.value;
    if (programId.length === 0) {
        return "loaded";
    }
    if (lastAnswer.value?.programId !== programId) {
        return "checking";
    }

    return lastAnswer.value.isLoaded ? "loaded" : "missing";
});

/** Not `statusForPriority()`: it answers yes as soon as any program is synced. */
function hasSyncedProgram(status: SyncStatus, programId: string): boolean {
    return (
        status.forStream({
            name: PROGRAM_SCOPE_STREAM,
            parameters: { program_id: programId },
        })?.subscription.hasSynced === true
    );
}

/**
 * Whether rows of the program came from the server. PowerSync forgets an expired subscription when it
 * tries to connect, even without a network, but it keeps the rows until the server answers. Rows
 * written on this device and not sent yet are in no bucket.
 */
async function hasProgramBucket(
    db: PowerSyncDatabase,
    programId: string,
): Promise<boolean> {
    const bucket = await db.getOptional(
        "SELECT 1 AS found FROM ps_buckets WHERE last_applied_op > 0 AND instr(name, ?) > 0 AND instr(name, ?) > 0 LIMIT 1",
        [`${PROGRAM_SCOPE_STREAM}|`, JSON.stringify([programId])],
    );

    return bucket !== null;
}

/**
 * Waits until the collections hold the rows that PowerSync received. A collection that is already loaded
 * finds them a moment later, in its tracking table, which it then empties.
 */
async function waitForReceivedRows(db: PowerSyncDatabase): Promise<void> {
    const trackingTables = Object.values(collectionRefs).flatMap(({ value: collection }) =>
        collection?.status === "ready" ? [collection.utils.getMeta().trackedTableName] : [],
    );
    if (trackingTables.length === 0) {
        return;
    }

    const findUnreadRow = `${trackingTables.map((table) => `SELECT 1 FROM ${table}`).join(" UNION ALL ")} LIMIT 1`;
    const deadline = Date.now() + ROWS_PATIENCE_MS;

    // A write lock: these tables are temporary, so only the connection that writes sees them.
    while (
        Date.now() < deadline &&
        (await db.writeLock((tx) => tx.getOptional(findUnreadRow))) !== null
    ) {
        await new Promise((resolve) => setTimeout(resolve, ROWS_CHECK_INTERVAL_MS));
    }
}

async function openProgramOnceRead(
    db: PowerSyncDatabase,
    programId: string,
): Promise<void> {
    try {
        await waitForReceivedRows(db);
    } catch (error) {
        console.error("The arrival of the program could not be followed:", error);
    }

    // The program or the user may have changed in the meantime.
    if (powerSyncDbRef.value === db && activeProgramIdRef.value === programId) {
        lastAnswer.value = { programId, isLoaded: true };
    }
}

function isNewlySynced(status: SyncStatus): boolean {
    const programId = activeProgramIdRef.value;

    return (
        programId.length > 0 &&
        programLoadState.value !== "loaded" &&
        hasSyncedProgram(status, programId)
    );
}

/** Follows the arrival of the data. Never takes them back: the page of an open program stays open. */
export function applyProgramLoadFromStatus(status: SyncStatus): void {
    const db = powerSyncDbRef.value;

    if (db !== null && isNewlySynced(status)) {
        void openProgramOnceRead(db, activeProgramIdRef.value);
    }
}

/**
 * Asks the device whether it holds the data of a program that was just opened.
 *
 * @param db
 * @param programId
 */
export async function readProgramLoad(
    db: PowerSyncDatabase,
    programId: string,
): Promise<void> {
    // Synced before it was opened: its rows were read long ago.
    if (isNewlySynced(db.currentStatus)) {
        lastAnswer.value = { programId: activeProgramIdRef.value, isLoaded: true };
    }
    if (programLoadState.value !== "checking") {
        return;
    }

    let isLoaded = false;
    try {
        isLoaded = await hasProgramBucket(db, programId);
    } catch (error) {
        console.error("The data of the program could not be checked:", error);
    }

    // The program or the user may have changed, or the data arrived, in the meantime.
    if (
        powerSyncDbRef.value === db &&
        activeProgramIdRef.value === programId &&
        programLoadState.value === "checking"
    ) {
        lastAnswer.value = { programId, isLoaded };
    }
}

export function resetProgramLoad(): void {
    lastAnswer.value = null;
}
