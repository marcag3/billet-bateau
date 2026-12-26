import { PowerSyncDatabase } from "@powersync/web";
import { appPowerSyncSchema } from "./app.powersync-schema";
import { createPowerSyncLogger } from "./powersync-logger";
import { DB_FILENAME } from "./powersync-runtime-state";

/** Long enough to download SQLite on a weak network the first time. */
export const OPEN_TIMEOUT_MS = 60_000;

/**
 * Frees what a database that did not open still holds. Deletes nothing: the file and its unsent
 * writes stay on the device.
 *
 * @param db
 */
async function discardUnopenedDatabase(db: PowerSyncDatabase): Promise<void> {
    // `close()` skips this when `init()` failed, and the cleanup timer would log an error every 2 minutes.
    (db.triggers as { dispose?: () => void }).dispose?.();

    try {
        await db.close();
    } catch {
        // `close()` rejects with the error of `init()`, before it reaches the connection.
        try {
            await db.database.close();
        } catch {
            // The connection did not open either.
        }
    }
}

/**
 * Opens the local database, or rejects. `init()` alone can wait forever: PowerSync only logs that the
 * script of its worker did not load.
 */
export async function openAppDatabase(): Promise<PowerSyncDatabase> {
    let fail: (error: Error) => void = () => undefined;
    const failure = new Promise<never>((_resolve, reject) => {
        fail = reject;
    });

    const db = new PowerSyncDatabase({
        schema: appPowerSyncSchema,
        database: {
            dbFilename: DB_FILENAME,
            ...(import.meta.env.DEV ? { useWebWorker: false } : {}),
        },
        logger: createPowerSyncLogger({
            onWorkerError: () =>
                fail(new Error("The PowerSync worker failed.")),
        }),
    });
    const timeout = setTimeout(
        () => fail(new Error("The local database took too long to open.")),
        OPEN_TIMEOUT_MS,
    );

    try {
        await Promise.race([db.init(), failure]);

        return db;
    } catch (error) {
        // Not awaited: `close()` waits for `init()`, which may still be stuck.
        void discardUnopenedDatabase(db);
        throw error;
    } finally {
        clearTimeout(timeout);
    }
}
