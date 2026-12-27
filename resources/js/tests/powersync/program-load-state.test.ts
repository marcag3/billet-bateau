import type { PowerSyncDatabase, SyncStatus } from "@powersync/web";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
    activeProgramIdRef,
    powerSyncDbRef,
} from "../../powersync/powersync-runtime-state";
import {
    applyProgramLoadFromStatus,
    programLoadState,
    readProgramLoad,
    resetProgramLoad,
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
function openDevice(status: SyncStatus, buckets: Record<string, number> = {}): PowerSyncDatabase {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec("CREATE TABLE ps_buckets (name TEXT, last_applied_op INTEGER)");
    for (const [name, lastAppliedOp] of Object.entries(buckets)) {
        sqlite.prepare("INSERT INTO ps_buckets VALUES (?, ?)").run(name, lastAppliedOp);
    }
    const db = {
        currentStatus: status,
        getOptional: async (sql: string, parameters: string[]) =>
            sqlite.prepare(sql).get(...parameters) ?? null,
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
        expect(programLoadState.value).toBe("loaded");

        applyProgramLoadFromStatus(statusWith({}));
        expect(programLoadState.value).toBe("loaded");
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
