import type { PowerSyncDatabase, SyncStatus } from "@powersync/web";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    activeProgramIdRef,
    collectionRefs,
    powerSyncDbRef,
} from "../../powersync/powersync-runtime-state";
import {
    applyProgramLoadFromStatus,
    programLoadState,
    readProgramLoad,
    resetProgramLoad,
    waitForProgramLoad,
} from "../../powersync/program-load-state";

/** The status of a device which keeps a subscription to each of these programs. */
function statusWith(hasSyncedByProgram: Record<string, boolean>): SyncStatus {
    return {
        // What PowerSync answers once any program is synced: it must not count for the others.
        statusForPriority: () => ({ hasSynced: true }),
        forStream: ({ name, parameters }: { name: string; parameters: { program_id: string } }) =>
            name === "program_scope" && parameters.program_id in hasSyncedByProgram
                ? { subscription: { hasSynced: hasSyncedByProgram[parameters.program_id] } }
                : undefined,
    } as unknown as SyncStatus;
}

/** A device with these buckets, named as the PowerSync service names them. */
function openDevice(
    status: SyncStatus,
    buckets: Record<string, number> = {},
    sqlite = new DatabaseSync(":memory:"),
): PowerSyncDatabase {
    sqlite.exec("CREATE TABLE ps_buckets (name TEXT, last_applied_op INTEGER)");
    for (const [name, lastAppliedOp] of Object.entries(buckets)) {
        sqlite.prepare("INSERT INTO ps_buckets VALUES (?, ?)").run(name, lastAppliedOp);
    }
    const db = {
        currentStatus: status,
        getOptional: async (sql: string, parameters: string[]) =>
            sqlite.prepare(sql).get(...parameters) ?? null,
        writeLock: async (read: (tx: unknown) => Promise<unknown>) =>
            read({ getOptional: async (sql: string) => sqlite.prepare(sql).get() ?? null }),
    } as unknown as PowerSyncDatabase;
    powerSyncDbRef.value = db;

    return db;
}

describe("whether the data of the open program are on the device", () => {
    beforeEach(() => {
        activeProgramIdRef.value = "paris";
    });

    afterEach(() => {
        resetProgramLoad();
        activeProgramIdRef.value = "";
        powerSyncDbRef.value = null;
        collectionRefs.trips.value = null;
        vi.useRealTimers();
    });

    it("says that a program never received is missing, even when another one is synced", async () => {
        const db = openDevice(statusWith({ local: true, paris: false }), {
            '28#program_scope|0["local"]': 12,
            '28#user_scope|0["paris"]': 12,
        });
        expect(programLoadState.value).toBe("checking");

        await readProgramLoad(db, "paris");

        expect(programLoadState.value).toBe("missing");
    });

    it("lets a question wait for the rows of a program that was just opened, but not for ever", async () => {
        vi.useFakeTimers();
        const isOver = vi.fn();
        const db = openDevice(statusWith({ paris: false }));
        await readProgramLoad(db, "paris");

        void waitForProgramLoad().then(isOver);
        await vi.advanceTimersByTimeAsync(4_900);
        expect(isOver).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(100);
        expect(isOver).toHaveBeenCalledOnce();

        void waitForProgramLoad().then(isOver);
        applyProgramLoadFromStatus(statusWith({ paris: true }));
        await vi.advanceTimersByTimeAsync(0);
        expect(isOver).toHaveBeenCalledTimes(2);

        await waitForProgramLoad();
    });

    it("says that a program without any row is loaded once PowerSync has synced it", async () => {
        await readProgramLoad(openDevice(statusWith({ paris: true })), "paris");

        expect(programLoadState.value).toBe("loaded");
    });

    it("recognizes a program loaded long ago, whose subscription expired without the network", async () => {
        const db = openDevice(statusWith({}), { '28#program_scope|0["paris"]': 12 });

        await readProgramLoad(db, "paris");

        expect(programLoadState.value).toBe("loaded");
    });

    it("does not count data that are received but not applied yet", async () => {
        const db = openDevice(statusWith({ paris: false }), { '28#program_scope|0["paris"]': 0 });

        await readProgramLoad(db, "paris");

        expect(programLoadState.value).toBe("missing");
    });

    it("turns loaded when the data arrive, and stays so while the program is open", async () => {
        await readProgramLoad(openDevice(statusWith({ paris: false })), "paris");

        applyProgramLoadFromStatus(statusWith({ paris: true }));
        await vi.waitFor(() => expect(programLoadState.value).toBe("loaded"));

        applyProgramLoadFromStatus(statusWith({}));
        expect(programLoadState.value).toBe("loaded");
    });

    describe("when the trips that arrive are not in their collection yet", () => {
        /** As TanStack DB does: it reads the new rows from a tracking table, and empties it. */
        async function receiveTrips() {
            vi.useFakeTimers();
            const sqlite = new DatabaseSync(":memory:");
            sqlite.exec("CREATE TEMP TABLE __trips_tracking_1 (id TEXT); INSERT INTO __trips_tracking_1 VALUES ('trip-1')");
            collectionRefs.trips.value = {
                status: "ready",
                utils: { getMeta: () => ({ trackedTableName: "__trips_tracking_1" }) },
            } as unknown as typeof collectionRefs.trips.value;
            await readProgramLoad(openDevice(statusWith({ paris: false }), {}, sqlite), "paris");
            applyProgramLoadFromStatus(statusWith({ paris: true }));

            return { readTrips: () => sqlite.exec("DELETE FROM __trips_tracking_1") };
        }

        it("waits for them: the lists would look empty", async () => {
            const { readTrips } = await receiveTrips();
            await vi.advanceTimersByTimeAsync(500);
            expect(programLoadState.value).toBe("missing");

            readTrips();
            await vi.advanceTimersByTimeAsync(100);
            expect(programLoadState.value).toBe("loaded");
        });

        it("opens the program anyway when they cannot be read, for the rest of its data", async () => {
            await receiveTrips();

            await vi.advanceTimersByTimeAsync(10_000);
            expect(programLoadState.value).toBe("loaded");
        });
    });

    it("does not keep the answer of a program for the next one", async () => {
        const db = openDevice(statusWith({ paris: true }));
        await readProgramLoad(db, "paris");

        activeProgramIdRef.value = "local";
        expect(programLoadState.value).toBe("checking");

        // An answer that arrives after the change of program.
        await readProgramLoad(db, "paris");
        expect(programLoadState.value).toBe("checking");
    });

    it("waits for nothing when no program is open", () => {
        activeProgramIdRef.value = "";

        expect(programLoadState.value).toBe("loaded");
    });
});
