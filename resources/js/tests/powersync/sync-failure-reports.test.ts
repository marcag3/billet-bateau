import type { SyncStatus } from "@powersync/common";
import * as Sentry from "@sentry/vue";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { hasBootstrappedCollection, outboxPendingCount } from "../../powersync/powersync-runtime-state";
import { toAppServerSyncError } from "../../powersync/sync-error";
import { watchServerAnswer } from "../../powersync/server-answer";
import { watchSyncFailures } from "../../powersync/sync-failure-reports";
import { SYNC_ERROR_GRACE_MS } from "../../powersync/sync-health";
import { recordSyncStatus, resetSyncFacts } from "../../powersync/sync-health-state";
import { JsonRequestError } from "../../services/http.client";

vi.mock("@sentry/vue", () => ({ captureException: vi.fn() }));

const RETRY_MS = 5_000;
const CUT = new TypeError("Failed to fetch");
let watching: AbortController;

function report(status: Partial<SyncStatus>): void {
    recordSyncStatus({ hasSynced: true, statusForPriority: () => ({ hasSynced: true }), ...status } as SyncStatus);
}

/** PowerSync tries again every 5 seconds, and keeps the error until a sync succeeds. */
function failFor(durationMs: number, downloadError: Error): void {
    for (let elapsedMs = 0; elapsedMs < durationMs; elapsedMs += RETRY_MS) {
        report({ connecting: true, downloadError });
        report({ downloadError });
        vi.advanceTimersByTime(RETRY_MS);
    }
}

const titles = () => vi.mocked(Sentry.captureException).mock.calls.map(([error]) => (error as Error).message);

beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(Sentry.captureException).mockClear();
    hasBootstrappedCollection.value = true;
    watching = new AbortController();
    watchSyncFailures(watching.signal);
});

afterEach(() => {
    watching.abort();
    outboxPendingCount.value = 0;
    hasBootstrappedCollection.value = false;
    resetSyncFacts();
    vi.useRealTimers();
});

describe("a download that fails", () => {
    test("is reported once, when it lasts, and again only after it worked", () => {
        failFor(SYNC_ERROR_GRACE_MS - RETRY_MS, new Error("Server Error"));
        expect(titles()).toEqual([]);

        failFor(60_000, new Error("Server Error"));
        expect(titles()).toEqual(["Sync download failed: Server Error"]);

        report({ connected: true });
        failFor(60_000, new Error("Server Error"));
        expect(titles()).toHaveLength(2);
    });

    describe("because its connection is cut", () => {
        const works = async () => Response.json({});
        const isDeploying = async () => new Response("Service Unavailable", { status: 503 });
        const isUnreachable = async () => {
            throw CUT;
        };
        let askServer: () => Promise<Response>;

        beforeEach(() => {
            vi.stubGlobal("fetch", () => askServer());
            watchServerAnswer(vi.fn(), vi.fn(), watching.signal);
        });

        afterEach(() => vi.unstubAllGlobals());

        async function cutFor(durationMs: number): Promise<void> {
            for (let elapsedMs = 0; elapsedMs < durationMs; elapsedMs += RETRY_MS) {
                report({ connecting: true, downloadError: CUT });
                report({ downloadError: CUT });
                await vi.advanceTimersByTimeAsync(RETRY_MS);
            }
        }

        test.each([
            ["is reported when only the sync service is down", works, ["Sync download failed: Failed to fetch"]],
            ["is not reported when the network is missing", isUnreachable, []],
            ["is not reported during a deploy, when the proxy answers for both", isDeploying, []],
        ])("%s", async (_case, answer, expected) => {
            askServer = answer;

            await cutFor(60_000);

            expect(titles()).toEqual(expected);
        });

        test("is not reported when the app comes back first from a deploy, unless the sync service stays down", async () => {
            askServer = isDeploying;
            await cutFor(60_000);
            askServer = works;

            await cutFor(SYNC_ERROR_GRACE_MS - RETRY_MS);
            expect(titles()).toEqual([]);

            await cutFor(30_000);
            expect(titles()).toEqual(["Sync download failed: Failed to fetch"]);
        });
    });

    test.each([
        ["the token expired", new Error("HTTP Unauthorized: JWT has expired")],
        ["the server restarts", toAppServerSyncError(new JsonRequestError("Bad Gateway", 502))],
        ["the session ended", toAppServerSyncError(new JsonRequestError("Unauthenticated.", 401))],
    ])("is never reported when %s", (_case, error) => {
        failFor(60_000, error);

        expect(titles()).toEqual([]);
    });
});

describe("an upload that fails", () => {
    test("is reported once, as soon as the server refuses the changes", () => {
        outboxPendingCount.value = 1;
        const uploadError = toAppServerSyncError(new JsonRequestError("Server Error", 500));
        for (let attempt = 0; attempt < 5; attempt += 1) {
            report({ connected: true, uploading: true, uploadError });
            report({ connected: true, uploadError });
            vi.advanceTimersByTime(RETRY_MS);
        }

        expect(titles()).toEqual(["Sync upload failed: Server Error"]);
    });

    test.each([
        ["a short deploy", 10_000],
        ["an outage behind the proxy, which every device would report", 60_000],
    ])("is not reported for %s", (_case, durationMs) => {
        outboxPendingCount.value = 1;
        const uploadError = toAppServerSyncError(new JsonRequestError("Service Unavailable", 503));
        for (let elapsedMs = 0; elapsedMs < durationMs; elapsedMs += RETRY_MS) {
            report({ connected: true, uploadError });
            vi.advanceTimersByTime(RETRY_MS);
        }

        expect(titles()).toEqual([]);
    });

    test("is not reported for a cut, nor once the changes have left", () => {
        report({ connected: true, uploadError: new Error("Received 503 - Service Unavailable") });
        outboxPendingCount.value = 1;
        report({ connected: true, uploadError: toAppServerSyncError(CUT) });
        vi.advanceTimersByTime(60_000);

        expect(titles()).toEqual([]);
    });
});
