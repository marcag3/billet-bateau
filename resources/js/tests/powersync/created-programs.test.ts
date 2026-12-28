import type { PowerSyncDatabase } from "@powersync/web";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createdProgramIds, watchCreatedPrograms } from "../../powersync/created-programs";

type Listener = { onResult: (result: { array: unknown[] }) => void; onError: (error: Error) => void };

/** A device whose upload queue is in a real SQLite, as PowerSync writes it. */
function openDevice() {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec("CREATE TABLE ps_crud (id INTEGER PRIMARY KEY, data TEXT)");
    let read: () => void = () => undefined;
    let fail: () => void = () => undefined;
    const db = {
        watch: (sql: string, _parameters: unknown[], { onResult, onError }: Listener) => {
            read = () => onResult({ array: sqlite.prepare(sql).all() });
            fail = () => onError(new Error("The queue cannot be read"));
        },
    } as unknown as PowerSyncDatabase;
    const closing = new AbortController();
    watchCreatedPrograms(db, closing.signal);

    return {
        write(op: string, type: string, id: string) {
            sqlite.prepare("INSERT INTO ps_crud (data) VALUES (?)").run(JSON.stringify({ op, type, id, data: {} }));
            read();
        },
        send() {
            sqlite.exec("DELETE FROM ps_crud");
            read();
        },
        read: () => read(),
        fail: () => fail(),
        close: () => closing.abort(),
    };
}

describe("the programs created on this device", () => {
    beforeEach(() => {
        createdProgramIds.value = null;
    });

    it("are unknown until the queue is read", () => {
        const device = openDevice();
        expect(createdProgramIds.value).toBeNull();

        device.read();
        expect(createdProgramIds.value).toEqual(new Set());
    });

    it("are those whose creation waits, not the ones that were only changed", () => {
        const device = openDevice();
        device.write("PATCH", "programs", "changed");
        device.write("PUT", "boats", "boat");
        device.write("PUT", "programs", "first");
        device.write("PUT", "programs", "second");

        expect(createdProgramIds.value).toEqual(new Set(["first", "second"]));
    });

    it("stay known once they are sent, until the database closes: their data take a moment to come", () => {
        const device = openDevice();
        device.write("PUT", "programs", "first");
        device.send();
        expect(createdProgramIds.value).toEqual(new Set(["first"]));

        device.close();
        expect(createdProgramIds.value).toBeNull();

        device.read();
        expect(createdProgramIds.value).toBeNull();
    });

    it("hold no program back when the queue cannot be read", () => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        openDevice().fail();

        expect(createdProgramIds.value).toEqual(new Set());
    });
});
