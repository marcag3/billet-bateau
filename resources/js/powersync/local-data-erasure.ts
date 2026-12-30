import type { PowerSyncDatabase } from "@powersync/web";
import { readDeviceValue, writeDeviceValue } from "../utilities/device-storage";

/** When a tab last erased the local data: each erasure gives it another value. */
const ERASURE_STORAGE_KEY = "billbateau.powersync.erasure";

let erasureAtStart: string | null = null;
let isWatching = false;

/** What the public type of PowerSync leaves out. */
type StatusReader = { resolveOfflineSyncStatus: () => Promise<void> };

/** The start of the triggers that PowerSync makes for the lists. */
const LIST_TRIGGERS = "type = 'trigger' AND name LIKE '\\_\\_ps\\_temp\\_trigger\\_%' ESCAPE '\\'";

/** PowerSync names its own tables `ps_…`. The others are those of the lists, which hold copies of the rows. */
const LIST_TABLES =
    "type = 'table' AND name NOT LIKE 'ps\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'";

/**
 * Erases the rows and the unsent writes. Never `disconnectAndClear()`, which leaves the lists of the other tabs in the
 * file (see `other-tabs.ts`): their triggers would copy there each row that it deletes, and nothing would erase the
 * copies of a tab that the phone killed. Here the lists of every tab go in the same transaction as the rows, so none
 * can start in between. A tab that is still open makes its own again: see `watchErasures()`.
 *
 * It empties the SQLite file, not the files of the browser. PowerSync keeps the pages of that file in IndexedDB, and
 * Chromium leaves the old ones on the disk, where no page can read them, until it compacts its own files.
 *
 * @param db
 * @param isStillWanted asked once nobody else writes: another tab may have opened the data for someone meanwhile
 */
export async function eraseLocalData(db: PowerSyncDatabase, isStillWanted: () => boolean = () => true): Promise<void> {
    await db.disconnect();
    let isErased = false;

    await db.writeTransaction(async (tx) => {
        if (!isStillWanted()) {
            return;
        }

        for (const [kind, isOfList] of [
            ["TRIGGER", LIST_TRIGGERS],
            ["TABLE", LIST_TABLES],
        ]) {
            const found = await tx.getAll<{ name: string }>(`SELECT name FROM sqlite_master WHERE ${isOfList}`);
            for (const { name } of found) {
                await tx.execute(`DROP ${kind} "${name}"`);
            }
        }

        // 1: with the tables that never leave the device, as `disconnectAndClear()` does.
        await tx.execute("SELECT powersync_clear(?)", [1]);
        // Before the end of the transaction: a tab that opens the data again waits for it.
        writeDeviceValue(ERASURE_STORAGE_KEY, `${Date.now()}-${Math.random()}`);
        isErased = true;
    });

    if (isErased) {
        // SQLite only marks as free the place of what it deletes, now or during the session: the names would stay in
        // pages of its file, which the browser keeps for good. This writes the file again without them, and nearly
        // nothing is left to write.
        try {
            await db.execute("VACUUM");
        } catch (error) {
            // As on a full disk. The rows are gone all the same: the next person must not wait for it.
            console.error("Erased names may still be in the SQLite file:", error);
        }
    }

    await (db as unknown as StatusReader).resolveOfflineSyncStatus();
}

/** Whether another tab erased the data that this one follows, even if `watchErasures()` did not tell it yet. */
export function isErasedByAnotherTab(): boolean {
    return isWatching && readDeviceValue(ERASURE_STORAGE_KEY) !== erasureAtStart;
}

/**
 * Tells when another tab erases the local data, once: the lists of this one then follow nothing. The browser may not
 * tell a tab that sleeps: its return to the foreground looks again.
 *
 * @param onErased
 * @param signal stops it
 */
export function watchErasures(onErased: () => void, signal: AbortSignal): void {
    erasureAtStart = readDeviceValue(ERASURE_STORAGE_KEY);
    isWatching = true;

    const listeners = new AbortController();
    signal.addEventListener("abort", () => {
        isWatching = false;
        listeners.abort();
    });

    const look = (): void => {
        if (isErasedByAnotherTab()) {
            listeners.abort();
            onErased();
        }
    };
    window.addEventListener("storage", look, { signal: listeners.signal });
    document.addEventListener("visibilitychange", look, { signal: listeners.signal });
}
