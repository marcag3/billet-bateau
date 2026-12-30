import type { CommonPowerSyncDatabase, Transaction as LocalTransaction } from "@powersync/common";
import { createTransaction, type OperationConfig, type PendingMutation, type Transaction } from "@tanstack/db";
import { PowerSyncTransactor } from "@tanstack/powersync-db-collection";
import { hasLostLocalData } from "../store/auth-marker";
import { translate } from "../utilities/i18n";
import { UserFacingError } from "../utilities/user-facing-error";
import { getAppPowerSyncContext } from "./app-powersync.runtime";
import type {
    PowerSyncCollectionKey,
    PowerSyncCollections,
} from "./collection-factories";
import { failedLists } from "./failed-lists";
import { formatSyncErrorMessage } from "./sync-error";
import { whileWriting } from "./writes-in-progress";

/**
 * The local database is closed, not open yet, or already the one of someone else. Or a list of it could not load: only
 * a reload helps then.
 */
export class LocalDataNotReadyError extends UserFacingError {
    public constructor() {
        super(translate(failedLists.value.size > 0 ? "sync.dataNeedsReload" : "sync.dataNotReady"));
        this.name = "LocalDataNotReadyError";
    }
}

/** The collection to read or write now. Throws `LocalDataNotReadyError` without one. */
export function readyCollection<K extends PowerSyncCollectionKey>(
    name: K,
): PowerSyncCollections[K] {
    const collection = getAppPowerSyncContext().collections[name].value;
    if (!collection) {
        throw new LocalDataNotReadyError();
    }

    return collection;
}

/**
 * What this device saved, and the server may still refuse: `useChangeAnnouncement()` tells staff what becomes of it.
 */
export type SavedChange<T = void> = {
    /** What the action returns. */
    value: T;
    /**
     * The numbers of the transactions that wait for the server. Empty when nothing had to change, as when another
     * device had already deleted the row.
     */
    actionIds: number[];
};

/** Nothing had to change. */
export const NOTHING_TO_SAVE: SavedChange = { value: undefined, actionIds: [] };

/**
 * Makes one change of an action. A function that changes rows for several actions takes it as its first parameter: it
 * then cannot save anything on its own.
 */
export type WriteRow = <K extends PowerSyncCollectionKey>(
    name: K,
    change: (collection: PowerSyncCollections[K]) => Transaction,
) => void;

/**
 * The same rows, where a deletion shows only once the device has saved it. Shown before, a deletion that the device
 * refuses would close the form or the row, and build it again without the focus.
 */
function deletedOnceSaved<K extends PowerSyncCollectionKey>(collection: PowerSyncCollections[K]): PowerSyncCollections[K] {
    const rows = Object.create(collection) as PowerSyncCollections[K];
    rows.delete = (keys: string | string[], config?: OperationConfig) =>
        collection.delete(keys, { ...config, optimistic: false });

    return rows;
}

/** What PowerSync gives a transaction in the queue: the same number for all its changes. */
async function lastQueued(tx: LocalTransaction): Promise<{ id: number; tx_id: number } | null> {
    return tx.getOptional("SELECT id, tx_id FROM ps_crud ORDER BY id DESC LIMIT 1");
}

/**
 * What the queue says beside each write of an action: the program it was made in, as many tables do not have it, and the
 * row may be gone from the server when the write arrives. The server words its refusal and files its answer with it.
 */
export type QueuedMetadata = Record<string, unknown> & { action_program_id?: string };

/** An action is made in one program: the first row that tells it counts for all, even if staff left it meanwhile. */
function withProgram(mutations: PendingMutation[], openProgramId: string): PendingMutation[] {
    const { programs } = getAppPowerSyncContext().collections;
    const ownIds = mutations.map(({ collection, modified }) => {
        const { id, program_id: programId } = modified as { id?: unknown; program_id?: unknown };

        return Object.is(collection, programs.value) ? id : programId;
    });
    const programId = ownIds.find((id): id is string => typeof id === "string" && id !== "") ?? openProgramId;
    if (programId === "") {
        return mutations;
    }

    return mutations.map((mutation) => ({
        ...mutation,
        metadata: { ...(mutation.metadata as QueuedMetadata | undefined), action_program_id: programId } satisfies QueuedMetadata,
    }));
}

/**
 * Saves these changes in one transaction, and returns its number in the queue. Null when they leave nothing for the
 * server.
 */
async function saveInQueue(
    database: CommonPowerSyncDatabase,
    changes: Transaction[],
    openProgramId: string,
): Promise<number | null> {
    let actionId: number | null = null;
    // The transactor uses nothing else of it. Read before the lock is free: another action may follow at once.
    const numbered = {
        logger: database.logger,
        writeTransaction: <T>(save: (tx: LocalTransaction) => Promise<T>) =>
            database.writeTransaction(async (tx) => {
                const before = await lastQueued(tx);
                const result = await save(tx);
                const after = await lastQueued(tx);
                actionId = after === null || after.id === before?.id ? null : after.tx_id;

                return result;
            }),
    } as unknown as CommonPowerSyncDatabase;
    const mutations = withProgram(changes.flatMap((transaction) => transaction.mutations), openProgramId);
    try {
        await new PowerSyncTransactor({ database: numbered }).applyTransaction({ mutations } as unknown as Transaction);
    } catch (error: unknown) {
        const created = findCreatedElsewhere(error, mutations);
        throw created === undefined ? error : new RowExistsError(created, { cause: error });
    }

    return actionId;
}

/** How SQLite refuses an id that is taken. */
const ROW_EXISTS_PATTERN = /UNIQUE constraint failed: ps_data__(\w+)\.id/;

/** Another tab saved a row with the same id, such as the departure of a trip, before this one received it. */
class RowExistsError extends Error {
    public constructor(
        public readonly created: PendingMutation,
        options: ErrorOptions,
    ) {
        super("Another tab has just created the same row.", options);
        this.name = "RowExistsError";
    }
}

function findCreatedElsewhere(error: unknown, mutations: PendingMutation[]): PendingMutation | undefined {
    const table = ROW_EXISTS_PATTERN.exec(formatSyncErrorMessage(error))?.[1] as PowerSyncCollectionKey | undefined;

    return (
        table &&
        mutations.find(({ type, collection }) => type === "insert" && Object.is(collection, readyCollection(table)))
    );
}

/** The rows of the other tab are already in the database: only their way to the lists of this one is left. */
const ROW_ARRIVAL_MS = 3_000;
const ROW_LOOK_INTERVAL_MS = 50;

/** The rows that belong to a departure. One transaction may save them with it, but each list receives its own later. */
const TABLES_OF_VOYAGE = ["passengers", "voyage_boat", "voyage_guide"] as const satisfies PowerSyncCollectionKey[];

/** Whether the lists of this tab have this row and, for a departure, all that the local database holds for it. */
async function hasArrived({ collection, key }: PendingMutation): Promise<boolean> {
    if (!collection.has(key)) {
        return false;
    }
    if (!Object.is(collection, readyCollection("voyages"))) {
        return true;
    }

    const database = getAppPowerSyncContext().powerSyncDbRef.value;
    if (!database) {
        throw new LocalDataNotReadyError();
    }
    for (const table of TABLES_OF_VOYAGE) {
        const rows = await database.getAll<{ id: string }>(`SELECT id FROM ${table} WHERE voyage_id = ?`, [key]);
        const list = readyCollection(table);
        if (!rows.every(({ id }) => list.has(id))) {
            return false;
        }
    }

    return true;
}

/**
 * Runs an action that may create a row whose id is not its own, such as the departure of a trip. When another tab
 * created it meanwhile, runs it again once this tab has that row and those that belong to it: the action then reads
 * them like any other. It fails when they do not arrive, rather than board someone twice.
 *
 * @param save reads all that it needs again each time, and saves with one `writeTogether()`: a refusal leaves nothing
 */
export async function againOnceCreated<T>(save: () => Promise<T>): Promise<T> {
    try {
        return await save();
    } catch (error: unknown) {
        if (!(error instanceof RowExistsError)) {
            throw error;
        }

        const deadline = performance.now() + ROW_ARRIVAL_MS;
        while (!(await hasArrived(error.created))) {
            if (performance.now() > deadline) {
                throw error;
            }
            await new Promise((resolve) => setTimeout(resolve, ROW_LOOK_INTERVAL_MS));
        }

        return save();
    }
}

/**
 * Saves everything that one action of staff changes: all of it, or nothing when it throws, even if the app closes
 * meanwhile. The changes leave for the server with the same number, and it accepts or refuses them together, in their
 * order: a row comes before its children, and a departure starts after it got its boats.
 *
 * Read and check the rows before: the changes are made at once, without an `await` between them. They show at once too,
 * except the deletions, which show once they are saved. The forms and the dialogs wait until then: `isWritingLocally`.
 *
 * It throws `LocalDataNotReadyError` when the database is closed or no longer theirs, and says nothing to staff.
 *
 * @returns What the action returns, once the device has saved it.
 */
export function writeTogether<T>(action: (write: WriteRow) => T): Promise<SavedChange<T>> {
    return whileWriting(() => saveTogether(action));
}

async function saveTogether<T>(action: (write: WriteRow) => T): Promise<SavedChange<T>> {
    const { activeProgramIdRef, powerSyncDbRef, currentUserIdRef } = getAppPowerSyncContext();
    const database = powerSyncDbRef.value;
    // The tabs share the queue: the one of the next person would send this change under their name.
    if (!database || hasLostLocalData(currentUserIdRef.value)) {
        throw new LocalDataNotReadyError();
    }

    let save!: () => void;
    let refuse!: (reason: unknown) => void;
    const saved = new Promise<void>((resolve, reject) => {
        save = resolve;
        refuse = reject;
    });

    // One for each change: TanStack DB merges the changes that a transaction makes to the same row, and the server would
    // receive the start of a departure with its creation, before its boats.
    const changes: Transaction[] = [];
    let isOver = false;
    const write: WriteRow = (name, change) => {
        if (isOver) {
            throw new Error("This change comes after its action was saved: remove the `await` before it.");
        }
        const transaction = createTransaction({ autoCommit: false, mutationFn: () => saved });
        changes.push(transaction);
        transaction.mutate(() => void change(deletedOnceSaved(readyCollection(name))));
    };

    let value: T;
    try {
        value = action(write);
    } catch (error: unknown) {
        changes.forEach((transaction) => transaction.rollback());
        throw error;
    } finally {
        isOver = true;
    }

    const shown = changes.map((transaction) => transaction.commit());
    const queued = saveInQueue(database, changes, activeProgramIdRef.value);
    queued.then(save, refuse);
    // Refused changes leave the screen one after the other: the action is over once they all did.
    await Promise.allSettled(shown);
    await Promise.all(shown);
    const actionId = await queued;

    return { value, actionIds: actionId === null ? [] : [actionId] };
}

/**
 * Saves one change on this device, and queues it for the server, like `writeTogether()`.
 *
 * An action that changes several rows uses `writeTogether()`: the server applies each call of this one separately, and
 * may refuse only one of them.
 *
 * @param change Makes the change, and returns its transaction.
 */
export async function writeLocally<K extends PowerSyncCollectionKey>(
    name: K,
    change: (collection: PowerSyncCollections[K]) => Transaction,
): Promise<SavedChange> {
    return writeTogether((write) => write(name, change));
}
