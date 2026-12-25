import { LogLevels } from "@powersync/common";
import * as Sentry from "@sentry/vue";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { createPowerSyncLogger } from "../../powersync/powersync-logger";

vi.mock("@sentry/vue", () => ({
    addBreadcrumb: vi.fn(),
    captureMessage: vi.fn(),
}));

beforeEach(() => {
    vi.mocked(Sentry.captureMessage).mockClear();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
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

        expect(Sentry.captureMessage).not.toHaveBeenCalled();
    });

    test.each([
        ["another error", new Error("Invalid token")],
        ["no error", undefined],
    ])("is reported with %s", (_name, error) => {
        logSyncError(error);

        expect(Sentry.captureMessage).toHaveBeenCalledOnce();
    });
});
