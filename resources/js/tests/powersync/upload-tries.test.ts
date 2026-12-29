import type { SyncStatus } from "@powersync/common";
import * as Sentry from "@sentry/vue";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { hasBootstrappedCollection, outboxPendingCount } from "../../powersync/powersync-runtime-state";
import { watchSyncFailures } from "../../powersync/sync-failure-reports";
import { recordSyncFacts, recordSyncStatus, resetSyncFacts, syncState, syncView } from "../../powersync/sync-health-state";
import { watchUploadQueueBlock } from "../../powersync/upload-queue-block";
import { InterceptedAnswerError, JsonRequestError, ServerUnreachableError } from "../../services/http.client";
import { createAppPowerSyncConnector } from "../../services/powersync.connector";
import { useAuthStore } from "../../store/auth.store";
import { createTestDatabase } from "../mocks/powersync-database";

const requestJson = vi.hoisted(() => vi.fn());

vi.mock("../../services/http.client", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    requestJson,
}));
vi.mock("@sentry/vue", () => ({ captureException: vi.fn() }));

const MINUTE_MS = 60_000;
/** Of PowerSync, after a try that failed. */
const RETRY_MS = 5_000;
const URL = "/api/powersync/upload";
const SENDING = "sync.toolbarStatusUploading";
const NOT_SENDING = "sync.toolbarStatusNotSending";

type Answer = (url: string, request: { body: string }) => Promise<unknown>;

const refuse = (status: number) => async () => Promise.reject(new JsonRequestError("No", status));
/** The limit of `http.client.ts`. */
const neverAnswer = () =>
    // eslint-disable-next-line no-restricted-globals -- On the fake clock: nothing waits.
    new Promise((_resolve, reject) => setTimeout(() => reject(new ServerUnreachableError(URL)), MINUTE_MS));
const accept: Answer = async (_url, { body }) => ({
    results: (JSON.parse(body) as { crud: unknown[] }).crud.map(() => ({ status: "applied" })),
});
const cut = async () => Promise.reject(new ServerUnreachableError(URL));

let database: ReturnType<typeof createTestDatabase>;
let page: AbortController;
/** What PowerSync says to this tab. It keeps an error until a try succeeds. */
let status: Partial<SyncStatus>;
/** The titles of the menu, each time that it changes. */
let titles: string[];

function look(): void {
    if (titles.at(-1) !== syncView.value.statusKey) {
        titles.push(syncView.value.statusKey);
    }
}

function report(next: Partial<SyncStatus>): void {
    status = { ...status, ...next };
    recordSyncStatus({ hasSynced: true, statusForPriority: () => ({ hasSynced: true }), ...status } as SyncStatus);
    look();
}

async function wait(durationMs: number): Promise<void> {
    for (let elapsedMs = 0; elapsedMs < durationMs; elapsedMs += 1_000) {
        await vi.advanceTimersByTimeAsync(1_000);
        look();
    }
}

function setQueue(count: number): void {
    database = createTestDatabase(
        Array.from({ length: count }, (_, index) => ({ op: "PATCH", type: "guides", id: `guide-${index}`, tx_id: index })),
    );
    outboxPendingCount.value = count;
}

/** A page load, on the same local data. */
async function openPage(): Promise<void> {
    page = new AbortController();
    watchUploadQueueBlock(database.db, page.signal);
    watchSyncFailures(page.signal);
    await vi.advanceTimersByTimeAsync(0);
    report({ connected: true });
}

function closePage(): void {
    page.abort();
    resetSyncFacts();
    status = {};
}

/** As PowerSync does it, with the wait before the next try. */
async function tryToSend(answer: Answer): Promise<void> {
    requestJson.mockImplementation(answer);
    report({ uploading: true });
    let isOver = false;
    const connector = createAppPowerSyncConnector(
        { ownerId: "marie", require: async () => undefined, follow: async () => undefined },
        page.signal,
    );
    void connector
        .uploadData(database.db)
        .then(
            () => report({ uploading: false, uploadError: undefined }),
            (uploadError: Error) => report({ uploading: false, uploadError }),
        )
        .finally(() => (isOver = true));

    await vi.advanceTimersByTimeAsync(0);
    while (!isOver) {
        await wait(1_000);
    }
    look();
    await wait(RETRY_MS);
}

async function tryTimes(count: number, answer: Answer): Promise<void> {
    for (let index = 0; index < count; index += 1) {
        await tryToSend(answer);
    }
}

const sending = () => (syncState.value.kind === "online" ? syncState.value.sending.kind : syncState.value.kind);

beforeEach(async () => {
    vi.useFakeTimers();
    vi.mocked(Sentry.captureException).mockClear();
    titles = [];
    status = {};
    hasBootstrappedCollection.value = true;
    setQueue(1);
    await openPage();
    titles = [];
});

afterEach(() => {
    closePage();
    hasBootstrappedCollection.value = false;
    outboxPendingCount.value = 0;
    vi.useRealTimers();
});

describe("uploads that never get an answer, while the server answers the rest", () => {
    test("show one state from a try to the next, then tell staff once", async () => {
        await tryTimes(5, neverAnswer);
        expect(titles).toEqual([SENDING]);

        await tryTimes(3, neverAnswer);
        expect(titles).toEqual([SENDING, NOT_SENDING]);
        expect(syncView.value.changes).toMatchObject({ titleKey: "sync.outboxCommitFailed.title" });

        await tryToSend(accept);
        outboxPendingCount.value = 0;
        await wait(1_000);
        expect(sending()).toBe("nothing");
    });

    // Without a shared worker, the tab that syncs sends its whole status to the others, in place of theirs.
    test("do the same in a tab that sends while another one syncs", async () => {
        const broadcast = setInterval(() => report({ uploading: false, uploadError: undefined }), 7_000);
        await tryTimes(8, neverAnswer);
        clearInterval(broadcast);

        expect(titles).toEqual([SENDING, NOT_SENDING]);
    });

    test("count as one trouble with the answers of a proxy, for staff and for us", async () => {
        for (let round = 0; round < 6; round += 1) {
            await tryToSend(neverAnswer);
            await tryToSend(refuse(504));
        }

        expect(titles).toEqual([SENDING, NOT_SENDING]);
        expect(Sentry.captureException).toHaveBeenCalledOnce();
    });

    test("start again when a part of a long queue leaves, not when staff make other changes", async () => {
        setQueue(150);
        closePage();
        await openPage();
        await tryTimes(5, neverAnswer);
        // The first hundred leaves, then nothing.
        await tryToSend((url, request) => ((JSON.parse(request.body) as { crud: unknown[] }).crud.length === 100 ? accept(url, request) : neverAnswer()));
        outboxPendingCount.value = 50;
        await tryTimes(4, neverAnswer);
        outboxPendingCount.value = 51;
        expect(sending()).toBe("sending");

        await tryTimes(1, neverAnswer);
        expect(sending()).toBe("failing");
    });
});

describe("once staff are told", () => {
    beforeEach(() => tryTimes(7, neverAnswer));

    test("a phone that slept says it still", async () => {
        expect(sending()).toBe("failing");
        await vi.advanceTimersByTimeAsync(6 * MINUTE_MS);
        await tryToSend(neverAnswer);

        expect(titles).toEqual([SENDING, NOT_SENDING]);
    });

    test("a page load says it still, before any try", async () => {
        closePage();
        titles = [];
        await openPage();

        expect(titles).toEqual([NOT_SENDING]);
    });

    test("a short cut hides it only while it lasts", async () => {
        const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
        recordSyncFacts();
        expect(sending()).toBe("offline");

        onLine.mockRestore();
        recordSyncFacts();
        expect(sending()).toBe("failing");
        await tryToSend(neverAnswer);
        expect(Sentry.captureException).toHaveBeenCalledOnce();
    });
});

describe("before staff are told, what proves nothing", () => {
    test.each([
        ["a cut", neverAnswer],
        ["the proxy of the server", refuse(503)],
    ])("the sleep of a phone, after %s", async (_case, answer) => {
        await tryToSend(answer);
        await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);
        // Its network often comes back a moment after its screen.
        await tryToSend(cut);

        expect(titles).toEqual([SENDING]);
    });

    test("the tries without a network, one for each change that staff make", async () => {
        await tryToSend(cut);
        for (let minute = 0; minute < 10; minute += 1) {
            recordSyncFacts({ serverAnswers: false });
            await tryToSend(cut);
            await wait(MINUTE_MS);
        }
        expect(sending()).toBe("offline");

        recordSyncFacts({ serverAnswers: true });
        await tryToSend(cut);
        expect(sending()).toBe("sending");
    });

    test("the page of a Wi-Fi, until the person signs in there", async () => {
        await tryToSend(async () => Promise.reject(new InterceptedAnswerError(URL)));
        await wait(20_000);
        await tryToSend(cut);

        expect(sending()).toBe("sending");
    });

    test("the tries of a session that expired", async () => {
        useAuthStore().$patch({ requiresReauthentication: true });
        await tryToSend(refuse(401));
        await wait(20_000);
        await tryToSend(refuse(401));
        useAuthStore().$patch({ requiresReauthentication: false });
        expect(sending()).toBe("waiting");
    });

    test("an error of the sync service, after which nobody tried to send the new change", async () => {
        report({ uploadError: new Error("Write checkpoint request timed out after 10000ms") });

        expect(sending()).toBe("waiting");
    });
});

test.each([
    ["only its proxy answers, as during a deploy", 503],
    ["the token of the session is refused", 419],
])("uploads that the server did not judge fail once it lasts: %s", async (_case, code) => {
    // Made long before, on a device that was offline.
    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);
    await tryTimes(3, refuse(code));
    expect(titles).toEqual([SENDING]);

    await tryTimes(1, refuse(code));
    expect(titles).toEqual([SENDING, NOT_SENDING]);
});
