import { LogLevels } from "@powersync/common";
import * as Sentry from "@sentry/vue";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createPowerSyncLogger } from "../../powersync/powersync-logger";
import { recordSyncFacts, resetSyncFacts } from "../../powersync/sync-health-state";

vi.mock("@sentry/vue", () => ({
    addBreadcrumb: vi.fn(),
    captureException: vi.fn(),
}));

beforeEach(() => {
    vi.mocked(Sentry.captureException).mockClear();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(resetSyncFacts);

const logError = (message: string, error?: unknown): void =>
    createPowerSyncLogger().log({ level: LogLevels.error, message, error });

/** As the shared worker of the tabs relays it: a plain object. */
const CLOSED_REMOTE = {
    __powersyncError: true,
    name: "ConnectionClosedError",
    message: "Called operation on closed remote",
    relay: { origin: "shared-sync-worker" },
};

test.each([
    ["an attempt to download, which the sync state follows", "Sync error", new Error("Invalid token")],
    ["a cut", "Error in crud upload loop", new TypeError("network error")],
    ["a tab that closed", "Error in crud upload loop", CLOSED_REMOTE],
    ["a token that ran out", "Error: Closed. Original cause [Error: [PSYNC_S2103] JWT has expired]", undefined],
])("does not report %s", (_name, message, error) => {
    logError(message, error);

    expect(Sentry.captureException).not.toHaveBeenCalled();
});

test("reports any other error at once, unless the network is missing", () => {
    logError("Uncaught exception in PowerSync shared sync worker", new Error("Something odd"));
    expect(Sentry.captureException).toHaveBeenCalledOnce();

    recordSyncFacts({ isBrowserOnline: false });
    logError("Uncaught exception in PowerSync shared sync worker", new Error("Something odd"));
    expect(Sentry.captureException).toHaveBeenCalledOnce();
});
