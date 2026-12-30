import type { PowerSyncDatabase } from "@powersync/web";
import { flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { activeProgramIdRef, powerSyncDbRef, setSyncClientReady } from "../../powersync/powersync-runtime-state";
import { attachProgramScopeStreamSubscription, detachProgramScopeStream } from "../../powersync/streams";

vi.mock("../../powersync/program-load-state", () => ({ PROGRAM_SCOPE_STREAM: "program_scope", readProgramLoad: async () => undefined }));

/** A database whose subscriptions arrive when the test says so. */
function openDatabase() {
    const unsubscribed: string[] = [];
    const arrivals = new Map<string, () => void>();
    powerSyncDbRef.value = {
        syncStream: (_name: string, { program_id: programId }: { program_id: string }) => ({
            subscribe: () =>
                new Promise((resolve) => {
                    arrivals.set(programId, () => resolve({ unsubscribe: () => unsubscribed.push(programId) }));
                }),
        }),
    } as unknown as PowerSyncDatabase;
    setSyncClientReady(true);

    return {
        unsubscribed,
        arrive: async (programId: string) => {
            arrivals.get(programId)?.();
            await flushPromises();
        },
    };
}

async function open(programId: string): Promise<void> {
    activeProgramIdRef.value = programId;
    await attachProgramScopeStreamSubscription();
}

describe("the subscription to the open program", () => {
    afterEach(() => {
        detachProgramScopeStream();
        activeProgramIdRef.value = "";
        powerSyncDbRef.value = null;
        setSyncClientReady(false);
    });

    it("ends when it arrives after the program was left", async () => {
        const { unsubscribed, arrive } = openDatabase();
        await open("p1");
        await open("");

        await arrive("p1");

        expect(unsubscribed).toEqual(["p1"]);
    });

    it("stays for the program that is open, whichever arrives last", async () => {
        const { unsubscribed, arrive } = openDatabase();
        await open("p1");
        await open("p2");

        await arrive("p2");
        await arrive("p1");
        expect(unsubscribed).toEqual(["p1"]);

        await open("");
        expect(unsubscribed).toEqual(["p1", "p2"]);
    });
});
