import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { PowerSyncDatabase } from "@powersync/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eraseLocalData, isErasedByAnotherTab, watchErasures } from "../../powersync/local-data-erasure";

const ERASURE_KEY = "billbateau.powersync.erasure";

/** As PowerSync stores them for the list of a tab. The claim of a tab is a lock of the browser: SQLite knows none. */
const listOf = (tab: string): string => `
    CREATE TABLE __bookings_tracking_${tab} (id TEXT, value TEXT);
    CREATE TRIGGER __ps_temp_trigger_delete____bookings_tracking_${tab}__0000 AFTER DELETE ON ps_data__bookings
    BEGIN INSERT INTO __bookings_tracking_${tab} VALUES (OLD.id, OLD.data); END;
`;

function openFile(path = ":memory:") {
    const sqlite = new DatabaseSync(path);
    sqlite.exec(`
        CREATE TABLE ps_data__bookings (id TEXT, data TEXT);
        INSERT INTO ps_data__bookings VALUES ('1', 'Marie Tremblay');
        ${listOf("aaaa")}
        ${listOf("bbbb")}
        INSERT INTO __bookings_tracking_bbbb VALUES ('2', 'Received while the tab slept');
    `);
    sqlite.function("powersync_clear", (flags) => {
        sqlite.exec("DELETE FROM ps_data__bookings");
        return flags;
    });

    const steps: string[] = [];
    const db = {
        disconnect: async () => void steps.push("disconnected"),
        execute: async (sql: string) => sqlite.exec(sql),
        resolveOfflineSyncStatus: async () => void steps.push("status read again"),
        writeTransaction: async (work: (tx: unknown) => Promise<void>) => {
            sqlite.exec("BEGIN");
            await work({
                execute: async (sql: string, parameters: never[] = []) => void sqlite.prepare(sql).run(...parameters),
                getAll: async (sql: string) => sqlite.prepare(sql).all(),
            });
            steps.push(`erased, ${window.localStorage.getItem(ERASURE_KEY) === null ? "not told" : "told"} before the end`);
            sqlite.exec("COMMIT");
        },
    };

    return {
        db: db as unknown as PowerSyncDatabase,
        steps,
        names: () => sqlite.prepare("SELECT name FROM sqlite_master").all().map(({ name }) => name),
        change: (sql: string) => sqlite.exec(sql),
        rows: () => sqlite.prepare("SELECT * FROM ps_data__bookings").all(),
    };
}

const tellOfErasure = (key: string | null = ERASURE_KEY): void => {
    window.dispatchEvent(new StorageEvent("storage", { key }));
};

const listening = new Set<AbortController>();

function watchFromAnotherTab() {
    const controller = new AbortController();
    listening.add(controller);
    const onErased = vi.fn();

    watchErasures(onErased, controller.signal);

    return { onErased, controller };
}

beforeEach(() => window.localStorage.clear());

afterEach(() => {
    listening.forEach((controller) => controller.abort());
    listening.clear();
});

describe("the erasure of the local data", () => {
    it("leaves no copy of a guest in the lists of any tab, even one that was killed", async () => {
        const { db, names, rows } = openFile();

        await eraseLocalData(db);

        expect(rows()).toEqual([]);
        expect(names()).toEqual(["ps_data__bookings"]);
    });

    it("leaves no name to read in the bytes of the file, even of a row that was deleted long before", async () => {
        const folder = mkdtempSync(join(tmpdir(), "erasure-"));
        const path = join(folder, "app.db");
        try {
            const { db, change } = openFile(path);
            change("INSERT INTO ps_data__bookings VALUES ('3', 'Luc Gagnon')");
            change("DELETE FROM ps_data__bookings WHERE id = '3'");
            expect(readFileSync(path, "latin1")).toContain("Marie Tremblay");

            await eraseLocalData(db);

            expect(readFileSync(path, "latin1")).not.toMatch(/Marie Tremblay|Luc Gagnon|Received while/);
        } finally {
            rmSync(folder, { recursive: true });
        }
    });

    it("tells the other tabs before one can make its lists again, and reads the status of the empty database", async () => {
        const { db, steps } = openFile();

        await eraseLocalData(db);

        expect(steps).toEqual(["disconnected", "erased, told before the end", "status read again"]);
    });
});

describe("a tab whose lists were erased by another one", () => {
    it("is told once, and knows it even before", async () => {
        const { onErased } = watchFromAnotherTab();
        expect(isErasedByAnotherTab()).toBe(false);

        await eraseLocalData(openFile().db);
        expect(isErasedByAnotherTab()).toBe(true);
        expect(onErased).not.toHaveBeenCalled();

        tellOfErasure();
        tellOfErasure();
        expect(onErased).toHaveBeenCalledOnce();
    });

    it("learns it when it comes back to the foreground, if it slept", async () => {
        const { onErased } = watchFromAnotherTab();
        await eraseLocalData(openFile().db);

        document.dispatchEvent(new Event("visibilitychange"));

        expect(onErased).toHaveBeenCalledOnce();
    });

    it("hears nothing of an erasure before it opened, of another change, nor once it is closed", async () => {
        await eraseLocalData(openFile().db);
        const { onErased, controller } = watchFromAnotherTab();

        tellOfErasure();
        tellOfErasure("app.locale");
        controller.abort();
        await eraseLocalData(openFile().db);
        tellOfErasure();

        expect(onErased).not.toHaveBeenCalled();
    });
});
