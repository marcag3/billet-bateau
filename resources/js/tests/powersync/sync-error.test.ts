import { describe, expect, test } from "vitest";
import { readSyncError, toAppServerSyncError } from "../../powersync/sync-error";
import { InterceptedAnswerError, JsonRequestError, ServerUnreachableError } from "../../services/http.client";

/** As the shared worker of the tabs passes an error on. */
const relay = ({ name, message, code }: Error & { code?: string }) => ({ name, message, code });

describe("an error of PowerSync or of the browser, which only has a text", () => {
    test.each([
        "network error",
        "TypeError: network error",
        "TypeError: Failed to fetch",
        "TypeError: NetworkError when attempting to fetch resource.",
        "Load failed",
        "AbortError: The user aborted a request.",
        "signal is aborted without reason",
        "AbortOperation: Pending fetch request to https://sync.test/sync/stream has been aborted.",
        "Delaying due to previously encountered CRUD item.",
        "Sync stream connection timed out after 30000ms",
        "Error: Write checkpoint request timed out after 30000ms",
        "TimeoutError: signal timed out",
        "Error: Failed to create websocket connection to wss://sync.example.com/sync/stream",
        "Failed to connect WebSocket",
    ])("is a cut: %s", (message) => {
        expect(readSyncError(message)?.cause).toBe("network");
    });

    test.each([
        ["ConnectionClosedError: Called operation on closed remote", "tab_closed"],
        ["Remote peer closed with request in flight", "tab_closed"],
        ["Error: Tab closed while handling uploadCrud", "tab_closed"],
        ["Error: Closed. Original cause [Error: [PSYNC_S2103] JWT has expired]", "token"],
        ["HTTP Unauthorized: JWT has expired", "token"],
        ["Storage failed after a network error on the volume", "other"],
        ["Image upload failed", "other"],
        ["Database lock timed out after 30000ms", "other"],
        ["AbortError: The transaction was aborted, so the request cannot be fulfilled.", "other"],
        ["SQLITE_ABORT: query aborted", "other"],
        ["current transaction is aborted, commands ignored until end of transaction block", "other"],
        ["abort due to constraint violation", "other"],
        ["Invalid token", "other"],
    ])("is not a cut: %s", (message, cause) => {
        expect(readSyncError(message)?.cause).toBe(cause);
    });

    test("is no error without a text", () => {
        expect([undefined, null, "", new Error(" ")].map(readSyncError)).toEqual([null, null, null, null]);
    });

    test("is not taken for a refusal of the app server", () => {
        const checkpoint = new Error("Received 503 - Service Unavailable when getting from /write-checkpoint2.json");

        expect(readSyncError(checkpoint)).toMatchObject({ cause: "other", isFromAppServer: false });
    });
});

describe("an error of our own requests, which carries a code through the worker", () => {
    test.each([
        [new ServerUnreachableError("/api/powersync/upload"), "network"],
        [new TypeError("Failed to fetch"), "network"],
        [new JsonRequestError("Votre session a expiré.", 401), "session"],
        [new JsonRequestError("CSRF token mismatch.", 419), "session"],
        [new JsonRequestError("Service Unavailable", 503), "gateway"],
        [new InterceptedAnswerError("/api/powersync/upload"), "gateway"],
        [new JsonRequestError("network error", 500), "other"],
        [new Error("Upload response does not match the entries sent."), "other"],
    ])("%s", (error, cause) => {
        expect(readSyncError(relay(toAppServerSyncError(error)))).toMatchObject({
            cause,
            isFromAppServer: true,
            message: expect.stringContaining(error.message),
        });
    });
});
