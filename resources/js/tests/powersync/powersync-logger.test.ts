import { LogLevels } from "@powersync/common";
import * as Sentry from "@sentry/vue";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createPowerSyncLogger } from "../../powersync/powersync-logger";
import { SYNC_ERROR_GRACE_MS } from "../../powersync/sync-health";
import { publishSyncHealthSnapshot, resetSyncHealthSnapshot } from "../../powersync/sync-health-state";

vi.mock("@sentry/vue", () => ({
    addBreadcrumb: vi.fn(),
    captureException: vi.fn(),
}));

beforeEach(() => {
    vi.mocked(Sentry.captureException).mockClear();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
    vi.useRealTimers();
    resetSyncHealthSnapshot();
});

const logSyncError = (error: unknown): void =>
    createPowerSyncLogger().log({
        level: LogLevels.error,
        message: "Sync error",
        error,
    });

describe("a sync error, which PowerSync logs apart from its message", () => {
    test.each([
        ["Chrome cut an open stream", new TypeError("network error")],
        ["it comes from the worker", { name: "TypeError", message: "network error" }],
    ])("is not reported when %s", (_name, error) => {
        logSyncError(error);

        expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    test.each([
        ["another error", new Error("Invalid token")],
        ["no error", undefined],
    ])("is reported with %s", (_name, error) => {
        logSyncError(error);

        expect(Sentry.captureException).toHaveBeenCalledOnce();
    });

    /** As the shared worker of the tabs relays it: a plain object. */
    const closedRemote = {
        __powersyncError: true,
        name: "ConnectionClosedError",
        message: "Called operation on closed remote",
        relay: { origin: "shared-sync-worker" },
    };

    test("is not reported when the tab that held the database closed, unless it lasts", () => {
        vi.useFakeTimers();
        logSyncError(closedRemote);
        publishSyncHealthSnapshot({ downloadError: "ConnectionClosedError: Called operation on closed remote" });
        vi.advanceTimersByTime(SYNC_ERROR_GRACE_MS - 1);
        logSyncError(closedRemote);
        expect(Sentry.captureException).not.toHaveBeenCalled();

        vi.advanceTimersByTime(1);
        logSyncError(closedRemote);
        expect(Sentry.captureException).toHaveBeenCalledOnce();
    });
});
