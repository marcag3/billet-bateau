import type { SyncStatus } from "@powersync/common";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { hasBootstrappedCollection, outboxPendingCount } from "../../powersync/powersync-runtime-state";
import { STUCK_CHANGES_MS, SYNC_ERROR_GRACE_MS } from "../../powersync/sync-health";
import { recordSyncFacts, recordSyncStatus, resetSyncFacts, syncFacts, syncState } from "../../powersync/sync-health-state";
import { toAppServerSyncError } from "../../powersync/sync-error";
import { JsonRequestError } from "../../services/http.client";
import { useAuthStore } from "../../store/auth.store";

const report = (overrides: Partial<SyncStatus> = {}): void =>
    recordSyncStatus({
        connected: false,
        connecting: true,
        hasSynced: true,
        uploading: false,
        downloading: false,
        statusForPriority: () => ({ hasSynced: false }),
        ...overrides,
    } as SyncStatus);

beforeEach(() => {
    vi.useFakeTimers();
    resetSyncFacts();
    hasBootstrappedCollection.value = true;
});

afterEach(() => {
    hasBootstrappedCollection.value = false;
    outboxPendingCount.value = 0;
    resetSyncFacts();
    vi.useRealTimers();
});

describe("time alone", () => {
    test("turns a connection that never opens into a missing network, without a new event", () => {
        report();
        vi.advanceTimersByTime(SYNC_ERROR_GRACE_MS - 1);
        expect(syncState.value).toMatchObject({ kind: "online", reception: "connecting" });

        vi.advanceTimersByTime(1);
        expect(syncState.value).toMatchObject({ kind: "offline" });
    });

    test("makes waiting changes stuck", () => {
        outboxPendingCount.value = 1;
        report();
        vi.advanceTimersByTime(STUCK_CHANGES_MS - 1);
        expect(syncState.value).toMatchObject({ kind: "offline", stuckSinceMs: null });

        vi.advanceTimersByTime(1);
        expect(syncState.value).toMatchObject({ stuckSinceMs: expect.any(Number) });
    });

    test("changes nothing once the sync is connected, or closed", () => {
        report();
        report({ connected: true, connecting: false });
        vi.advanceTimersByTime(STUCK_CHANGES_MS);
        expect(syncState.value).toMatchObject({ kind: "online", reception: "up_to_date" });

        report();
        resetSyncFacts();
        expect(vi.getTimerCount()).toBe(0);
    });
});

test("the wait starts again once the queue has been empty", () => {
    outboxPendingCount.value = 1;
    const first = syncFacts.value.waitingSinceMs;
    vi.advanceTimersByTime(1_000);
    outboxPendingCount.value = 2;
    expect(syncFacts.value.waitingSinceMs).toBe(first);

    outboxPendingCount.value = 0;
    outboxPendingCount.value = 1;
    expect(syncFacts.value.waitingSinceMs).toBe(first! + 1_000);
});

test("an answer of the app server is forgotten once the stream opens", () => {
    report({ connecting: false, downloadError: new TypeError("Failed to fetch") });
    recordSyncFacts({ serverAnswers: false });
    expect(syncState.value).toMatchObject({ kind: "offline" });

    report({ connected: true, connecting: false, downloadError: new TypeError("Failed to fetch") });
    expect(syncFacts.value.serverAnswers).toBeNull();
    expect(syncState.value).toMatchObject({ kind: "online", reception: "connecting" });
});

test("the session comes from the auth store alone, not from an error that PowerSync keeps", () => {
    report({ connected: true, connecting: false });
    useAuthStore().$patch({ requiresReauthentication: true });
    expect(syncState.value).toMatchObject({ kind: "session_expired" });

    useAuthStore().$patch({ requiresReauthentication: false });
    expect(syncState.value).toMatchObject({ kind: "online" });
});

test("an upload is a failure at once when the server itself refuses it", () => {
    outboxPendingCount.value = 1;
    report({ connected: true, connecting: false, uploadError: toAppServerSyncError(new JsonRequestError("No", 500)) });

    expect(syncState.value).toMatchObject({ sending: { kind: "failing" } });
});

test("an error of PowerSync itself is a failure once changes have waited for it", () => {
    report({ connected: true, connecting: false, uploadError: new Error("disk I/O error") });
    vi.advanceTimersByTime(60_000);
    outboxPendingCount.value = 1;
    vi.advanceTimersByTime(SYNC_ERROR_GRACE_MS - 1);
    expect(syncState.value).toMatchObject({ sending: { kind: "waiting" } });

    vi.advanceTimersByTime(1);
    expect(syncState.value).toMatchObject({ sending: { kind: "failing" } });
});
