import type { PowerSyncDatabase } from "@powersync/web";
import { describe, expect, it, vi } from "vitest";
import { cleanUpInOneTransaction, followChangesOfOtherTabs } from "../../powersync/other-tabs";

type Options = { source: string; useStorage?: boolean; setupContext?: unknown };

/** `isShared`: all the tabs go through one connection, as on a computer. */
function openDatabase({ isShared, isWithoutWorker = false }: { isShared: boolean; isWithoutWorker?: boolean }) {
    const transaction = { name: "transaction" };
    const removeTrigger = vi.fn(async (_options?: { context?: unknown }) => undefined);
    const createDiffTrigger = vi.fn(async (_options: Options) => removeTrigger);
    const db = {
        database: { getConfiguration: () => ({ enableMultiTabs: isShared, requiresPersistentTriggers: isWithoutWorker }) },
        triggers: { createDiffTrigger },
        writeTransaction: vi.fn((work: (tx: unknown) => Promise<unknown>) => work(transaction)),
    };

    return {
        createDiffTrigger,
        removeTrigger,
        transaction,
        stop: followChangesOfOtherTabs(db as unknown as PowerSyncDatabase),
        /** What a collection does when it loads. */
        load: (source: string) => db.triggers.createDiffTrigger({ source }),
    };
}

describe("the changes that another tab writes or receives", () => {
    it("are noted in the file of the database when each tab opens it itself: a temporary trigger only sees its own tab", async () => {
        const { load, createDiffTrigger, transaction } = openDatabase({ isShared: false });

        await load("trips");

        expect(createDiffTrigger).toHaveBeenCalledExactlyOnceWith({ source: "trips", useStorage: true, setupContext: transaction });
    });

    it("are noted there too where PowerSync decides it, as in development, so that they are removed at the end", async () => {
        const { load, stop, removeTrigger } = openDatabase({ isShared: true, isWithoutWorker: true });

        await load("trips");
        await stop();

        expect(removeTrigger).toHaveBeenCalledOnce();
    });

    it("need nothing when the tabs share one connection", async () => {
        const { load, createDiffTrigger, stop, removeTrigger } = openDatabase({ isShared: true });

        await load("trips");
        await stop();

        expect(createDiffTrigger).toHaveBeenCalledExactlyOnceWith({ source: "trips" });
        expect(removeTrigger).not.toHaveBeenCalled();
    });

    it("leave no copy of the rows behind, even of a list that was still loading", async () => {
        const { load, createDiffTrigger, stop, removeTrigger, transaction } = openDatabase({ isShared: false });
        await load("trips");
        let finish: () => void = () => undefined;
        createDiffTrigger.mockImplementationOnce(async () => {
            await new Promise<void>((resolve) => (finish = resolve));
            return removeTrigger;
        });
        const loading = load("bookings");

        const stopping = stop();
        finish();
        await Promise.all([loading, stopping]);

        expect(removeTrigger.mock.calls).toEqual([[{ context: transaction }], [{ context: transaction }]]);
        await expect(load("boats")).rejects.toThrow("closing");
    });

    it("are not forgotten twice: a list that nobody uses removes its own trigger", async () => {
        const { load, stop, removeTrigger } = openDatabase({ isShared: false });
        const remove = await load("trips");

        await remove();
        await stop();

        expect(removeTrigger).toHaveBeenCalledOnce();
    });
});

describe("what a closed tab left in the file", () => {
    it("is removed in one transaction, by PowerSync, which knows the tabs that are still open", async () => {
        const steps: string[] = [];
        /** Written like the one of PowerSync: `db` is a getter of the class. */
        class Triggers {
            readonly claims = "claims of the tabs";

            get db() {
                return database;
            }

            async cleanupResources() {
                await this.db.database.writeLock(async (context) => {
                    steps.push(`${context}, ${this.claims}, ${this.db.logger}`);
                });
            }
        }
        type Work = (context: string) => Promise<void>;
        const database = {
            logger: "logger",
            database: {
                writeLock: (work: Work) => work("one write for each statement"),
                writeTransaction: (work: Work) => work("one transaction"),
            },
            triggers: new Triggers(),
        };

        cleanUpInOneTransaction(database as unknown as PowerSyncDatabase);
        await database.triggers.cleanupResources();

        expect(steps).toEqual(["one transaction, claims of the tabs, logger"]);
    });
});
