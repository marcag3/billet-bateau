import { describe, expect, test } from "vitest";
import {
    deriveSyncHealth,
    findSyncAlert,
    findSyncObstacle,
    isBenignNetworkErrorMessage,
    isBenignUploadFailureForSyncHealth,
    isInsideConnectingGrace,
    shouldReportDownloadSyncErrorToSentry,
    shouldReportUploadSyncErrorToSentry,
    shouldSuppressPowerSyncErrorForSentry,
    SYNC_CONNECTING_GRACE_MS,
    SYNC_ERROR_GRACE_MS,
    type SyncHealthSnapshot,
} from "../../powersync/sync-health";

const nowMs = 1_700_000_000_000;

function snapshot(
    overrides: Partial<SyncHealthSnapshot> = {},
): SyncHealthSnapshot {
    return {
        hasBootstrapped: true,
        persistenceUnavailable: false,
        bootstrapError: "",
        browserOnline: true,
        connected: false,
        connecting: false,
        uploading: false,
        downloading: false,
        hasSynced: true,
        lastSyncedAt: new Date("2024-06-01T12:00:00Z"),
        downloadError: "",
        uploadError: "",
        userScopeHasSynced: false,
        connectingSinceMs: null,
        troubleSinceMs: null,
        downloadFaultSinceMs: null,
        serverAnswers: null,
        ...overrides,
    };
}

describe("deriveSyncHealth", () => {
    test("reports live sync when connected without download errors", () => {
        const result = deriveSyncHealth(
            snapshot({ connected: true, hasSynced: true }),
            nowMs,
        );

        expect(result.phase).toBe("live");
        expect(result.toolbarIcon).toBe("cloud_done");
    });

    test("reports uploading when connected and upload is in progress", () => {
        const result = deriveSyncHealth(
            snapshot({ connected: true, hasSynced: true, uploading: true }),
            nowMs,
        );

        expect(result.phase).toBe("live");
        expect(result.toolbarIcon).toBe("cloud_sync");
        expect(result.toolbarStatusKey).toBe("sync.toolbarStatusUploading");
    });

    test("reports downloading when connected and download is in progress", () => {
        const result = deriveSyncHealth(
            snapshot({ connected: true, hasSynced: true, downloading: true }),
            nowMs,
        );

        expect(result.phase).toBe("live");
        expect(result.toolbarIcon).toBe("cloud_sync");
        expect(result.toolbarStatusKey).toBe("sync.toolbarStatusDownloading");
    });

    test("prefers uploading over downloading when both are active", () => {
        const result = deriveSyncHealth(
            snapshot({
                connected: true,
                hasSynced: true,
                uploading: true,
                downloading: true,
            }),
            nowMs,
        );

        expect(result.toolbarStatusKey).toBe("sync.toolbarStatusUploading");
    });

    test("reports stale local data after connecting grace expires", () => {
        const result = deriveSyncHealth(
            snapshot({
                connected: false,
                hasSynced: true,
                connectingSinceMs: nowMs - SYNC_CONNECTING_GRACE_MS - 1,
            }),
            nowMs,
        );

        expect(result.phase).toBe("stale_local");
        expect(result.toolbarSeverity).toBe("warning");
    });

    test("shows stale local immediately when download error is present", () => {
        const result = deriveSyncHealth(
            snapshot({
                connected: false,
                hasSynced: true,
                downloadError: "WebSocket connection failed",
                connectingSinceMs: nowMs - 1_000,
            }),
            nowMs,
        );

        expect(result.phase).toBe("stale_local");
    });

    test("stays in connecting phase inside grace window", () => {
        const result = deriveSyncHealth(
            snapshot({
                connected: false,
                connecting: true,
                hasSynced: true,
                connectingSinceMs: nowMs - 2_000,
            }),
            nowMs,
        );

        expect(result.phase).toBe("connecting");
        expect(result.toolbarIcon).toBe("cloud_sync");
    });

    test("reports offline when browser is offline", () => {
        const result = deriveSyncHealth(
            snapshot({
                browserOnline: false,
                connected: false,
                hasSynced: true,
            }),
            nowMs,
        );

        expect(result.phase).toBe("offline");
    });

    test("reports idle when PowerSync has not bootstrapped yet", () => {
        const result = deriveSyncHealth(
            snapshot({
                hasBootstrapped: false,
                connected: false,
                hasSynced: false,
            }),
            nowMs,
        );

        expect(result.phase).toBe("idle");
    });

    test("reports live when connected with a transient download error", () => {
        const result = deriveSyncHealth(
            snapshot({
                connected: true,
                hasSynced: true,
                downloadError: "TypeError: Failed to fetch",
            }),
            nowMs,
        );

        expect(result.phase).toBe("live");
        expect(result.toolbarIcon).toBe("cloud_sync");
    });

    test("reports sync blocked when online without prior sync", () => {
        const result = deriveSyncHealth(
            snapshot({
                connected: false,
                hasSynced: false,
                downloadError: "Server Error",
                troubleSinceMs: nowMs - SYNC_ERROR_GRACE_MS,
            }),
            nowMs,
        );

        expect(result.phase).toBe("sync_blocked");
    });

    test("does not call a first sync blocked for a short cut", () => {
        const result = deriveSyncHealth(
            snapshot({
                hasSynced: false,
                downloadError: "Failed to fetch",
                troubleSinceMs: nowMs - SYNC_ERROR_GRACE_MS + 1,
            }),
            nowMs,
        );

        expect(result.phase).toBe("connecting");
    });

    test("reports stale local when connecting flag persists after grace expires", () => {
        const result = deriveSyncHealth(
            snapshot({
                connected: false,
                connecting: true,
                hasSynced: true,
                connectingSinceMs: nowMs - SYNC_CONNECTING_GRACE_MS - 1,
            }),
            nowMs,
        );

        expect(result.phase).toBe("stale_local");
        expect(result.toolbarStatusKey).toBe("sync.toolbarStatusStale");
    });

    test("reports unavailable when persistence is unavailable", () => {
        const result = deriveSyncHealth(
            snapshot({
                persistenceUnavailable: true,
                hasBootstrapped: false,
            }),
            nowMs,
        );

        expect(result.phase).toBe("unavailable");
    });
});

describe("isInsideConnectingGrace", () => {
    test("returns false when connecting has not started", () => {
        expect(isInsideConnectingGrace(null, nowMs)).toBe(false);
    });

    test("returns true inside grace period", () => {
        expect(isInsideConnectingGrace(nowMs - 1_000, nowMs)).toBe(true);
    });

    test("returns false after grace period", () => {
        expect(
            isInsideConnectingGrace(
                nowMs - SYNC_CONNECTING_GRACE_MS,
                nowMs,
            ),
        ).toBe(false);
    });
});

describe("isBenignNetworkErrorMessage", () => {
    test.each([
        "network error",
        "TypeError: network error",
        "TypeError: Failed to fetch",
        "Failed to fetch /api/me",
        "Load failed",
        "AbortError: The user aborted a request.",
        "signal is aborted without reason",
        "AbortOperation: Pending fetch request to https://sync.test/sync/stream has been aborted.",
        "Delaying due to previously encountered CRUD item.",
        "Sync stream connection timed out after 30000ms",
        "Error: Write checkpoint request timed out after 30000ms",
        "TimeoutError: signal timed out",
    ])("recognizes a cut: %s", (message) => {
        expect(isBenignNetworkErrorMessage(message)).toBe(true);
    });

    test.each([
        "Storage failed after a network error on the volume",
        "JsonRequestError: network error",
        "Image upload failed",
        "Database lock timed out after 30000ms",
        "AbortError: The transaction was aborted, so the request cannot be fulfilled.",
        "SQLITE_ABORT: query aborted",
        "current transaction is aborted, commands ignored until end of transaction block",
        "abort due to constraint violation",
    ])("does not take another problem for a cut: %s", (message) => {
        expect(isBenignNetworkErrorMessage(message)).toBe(false);
    });
});

describe("isBenignUploadFailureForSyncHealth", () => {
    test("treats network failures as benign when browser is offline", () => {
        expect(
            isBenignUploadFailureForSyncHealth("Failed to fetch", {
                browserOnline: false,
                connectingSinceMs: null,
                troubleSinceMs: null,
                nowMs,
            }),
        ).toBe(true);
    });

    test("treats network failures as benign inside connecting grace", () => {
        expect(
            isBenignUploadFailureForSyncHealth("Failed to fetch", {
                browserOnline: true,
                connectingSinceMs: nowMs - 1_000,
                troubleSinceMs: null,
                nowMs,
            }),
        ).toBe(true);
    });

    test.each(["Failed to fetch", "TypeError: network error"])(
        "treats « %s » as benign when the browser believes it is online",
        (message) => {
            expect(
                isBenignUploadFailureForSyncHealth(message, {
                    browserOnline: true,
                    connectingSinceMs: null,
                    troubleSinceMs: null,
                    nowMs,
                }),
            ).toBe(true);
        },
    );
});

describe("shouldReportUploadSyncErrorToSentry", () => {
    test("does not report empty upload errors", () => {
        expect(
            shouldReportUploadSyncErrorToSentry("", snapshot(), nowMs),
        ).toBe(false);
    });

    test("does not report benign failures inside connecting grace", () => {
        expect(
            shouldReportUploadSyncErrorToSentry(
                "Failed to fetch",
                snapshot({
                    connected: false,
                    connectingSinceMs: nowMs - 1_000,
                }),
                nowMs,
            ),
        ).toBe(false);
    });

    test("reports non-benign upload failures when online past grace", () => {
        expect(
            shouldReportUploadSyncErrorToSentry(
                "Validation failed for bookings",
                snapshot({
                    connected: true,
                    connectingSinceMs: nowMs - SYNC_CONNECTING_GRACE_MS - 1,
                }),
                nowMs,
            ),
        ).toBe(true);
    });

    test("does not report a cut when online and disconnected past grace", () => {
        expect(
            shouldReportUploadSyncErrorToSentry(
                "Failed to fetch",
                snapshot({
                    connected: false,
                    connectingSinceMs: nowMs - SYNC_CONNECTING_GRACE_MS - 1,
                }),
                nowMs,
            ),
        ).toBe(false);
    });
});

describe("the connection to the local database, closed with the tab that held it", () => {
    const CLOSED = "ConnectionClosedError: Called operation on closed remote";
    const blockedFor = (durationMs: number) =>
        snapshot({
            hasSynced: false,
            troubleSinceMs: nowMs - durationMs,
            downloadFaultSinceMs: nowMs - durationMs,
        });

    test.each([
        CLOSED,
        "Called operation on closed remote",
        "Remote peer closed with request in flight",
        "Error: Tab closed while handling uploadCrud",
    ])("is a failure only once it lasts: %s", (message) => {
        const recent = blockedFor(SYNC_ERROR_GRACE_MS - 1);
        const lasting = blockedFor(SYNC_ERROR_GRACE_MS);

        expect(shouldReportUploadSyncErrorToSentry(message, recent, nowMs)).toBe(false);
        expect(shouldReportUploadSyncErrorToSentry(message, lasting, nowMs)).toBe(true);
        expect(shouldReportDownloadSyncErrorToSentry(message, lasting, nowMs)).toBe(true);
        expect(shouldSuppressPowerSyncErrorForSentry(message, { ...recent, nowMs })).toBe(true);
        expect(shouldSuppressPowerSyncErrorForSentry(message, { ...lasting, nowMs })).toBe(false);
    });

    test("is not a missing network: staff read why the data stay away", () => {
        expect(isBenignNetworkErrorMessage(CLOSED)).toBe(false);
        expect(findSyncAlert({ ...blockedFor(SYNC_ERROR_GRACE_MS - 1), downloadError: CLOSED }, nowMs)).toBeNull();
        expect(findSyncAlert({ ...blockedFor(SYNC_ERROR_GRACE_MS), downloadError: CLOSED }, nowMs)).toBe("download");
    });
});

describe("findSyncAlert", () => {
    test.each(["Unauthenticated.", "Server Error"])("says nothing without network after: %s", (error) => {
        const failing = snapshot({ downloadError: error, uploadError: error, downloadFaultSinceMs: 0 });

        expect(findSyncAlert(failing, nowMs)).not.toBeNull();
        expect(findSyncAlert({ ...failing, browserOnline: false }, nowMs)).toBeNull();
    });
});

describe("shouldReportDownloadSyncErrorToSentry", () => {
    test("does not report empty download errors", () => {
        expect(
            shouldReportDownloadSyncErrorToSentry("", snapshot(), nowMs),
        ).toBe(false);
    });

    test("reports download errors while sync is blocked", () => {
        expect(
            shouldReportDownloadSyncErrorToSentry(
                "Invalid token",
                snapshot({
                    connected: false,
                    hasSynced: false,
                    downloadError: "Invalid token",
                    troubleSinceMs: nowMs - SYNC_ERROR_GRACE_MS,
                }),
                nowMs,
            ),
        ).toBe(true);
    });

    test("does not report download errors during stale local phase", () => {
        expect(
            shouldReportDownloadSyncErrorToSentry(
                "WebSocket connection failed",
                snapshot({
                    connected: false,
                    hasSynced: true,
                    downloadError: "WebSocket connection failed",
                    connectingSinceMs: nowMs - 1_000,
                }),
                nowMs,
            ),
        ).toBe(false);
    });

    test("does not report download errors while live", () => {
        expect(
            shouldReportDownloadSyncErrorToSentry(
                "Transient error",
                snapshot({ connected: true, hasSynced: true }),
                nowMs,
            ),
        ).toBe(false);
    });

    test("does not report benign network download errors while sync is blocked", () => {
        expect(
            shouldReportDownloadSyncErrorToSentry(
                "TypeError: Failed to fetch",
                snapshot({
                    connected: false,
                    hasSynced: false,
                    downloadError: "TypeError: Failed to fetch",
                }),
                nowMs,
            ),
        ).toBe(false);
    });

    test("does not report connected transient download failures", () => {
        expect(
            shouldReportDownloadSyncErrorToSentry(
                "TypeError: Failed to fetch",
                snapshot({
                    connected: true,
                    hasSynced: true,
                    downloadError: "TypeError: Failed to fetch",
                }),
                nowMs,
            ),
        ).toBe(false);
    });
});

describe("shouldSuppressPowerSyncErrorForSentry", () => {
    const onlinePastGrace = {
        browserOnline: true,
        connectingSinceMs: nowMs - SYNC_CONNECTING_GRACE_MS - 1,
        downloadFaultSinceMs: null,
        nowMs,
    };

    test("suppresses empty messages", () => {
        expect(shouldSuppressPowerSyncErrorForSentry("", onlinePastGrace)).toBe(
            true,
        );
    });

    test("suppresses Firefox network errors", () => {
        expect(
            shouldSuppressPowerSyncErrorForSentry(
                "TypeError: NetworkError when attempting to fetch resource.",
                onlinePastGrace,
            ),
        ).toBe(true);
    });

    test("suppresses failed to fetch while online", () => {
        expect(
            shouldSuppressPowerSyncErrorForSentry(
                "Failed to fetch",
                onlinePastGrace,
            ),
        ).toBe(true);
    });

    test("suppresses websocket connection failures while online", () => {
        expect(
            shouldSuppressPowerSyncErrorForSentry(
                "Error: Failed to create websocket connection to wss://sync.example.com/sync/stream",
                onlinePastGrace,
            ),
        ).toBe(true);
    });

    test("suppresses failed to connect websocket while online", () => {
        expect(
            shouldSuppressPowerSyncErrorForSentry(
                "Failed to connect WebSocket",
                onlinePastGrace,
            ),
        ).toBe(true);
    });

    test("suppresses any message while browser is offline", () => {
        expect(
            shouldSuppressPowerSyncErrorForSentry("Invalid token", {
                browserOnline: false,
                connectingSinceMs: null,
                downloadFaultSinceMs: null,
                nowMs,
            }),
        ).toBe(true);
    });

    test("suppresses any message inside connecting grace", () => {
        expect(
            shouldSuppressPowerSyncErrorForSentry("Invalid token", {
                browserOnline: true,
                connectingSinceMs: nowMs - 1_000,
                downloadFaultSinceMs: null,
                nowMs,
            }),
        ).toBe(true);
    });

    test("does not suppress non-network errors while online past grace", () => {
        expect(
            shouldSuppressPowerSyncErrorForSentry(
                "Invalid token",
                onlinePastGrace,
            ),
        ).toBe(false);
    });

    test("suppresses JWT expiry during stream teardown while online past grace", () => {
        expect(
            shouldSuppressPowerSyncErrorForSentry(
                "Error: Closed. Original cause [Error: [PSYNC_S2103] JWT has expired]",
                onlinePastGrace,
            ),
        ).toBe(true);
    });

    test("suppresses unauthenticated when Laravel session has expired", () => {
        expect(
            shouldSuppressPowerSyncErrorForSentry(
                "Error: Unauthenticated.",
                onlinePastGrace,
            ),
        ).toBe(true);
    });

    test("suppresses transient credentials 502 while online past grace", () => {
        expect(
            shouldSuppressPowerSyncErrorForSentry(
                "Error: Request to /api/powersync/credentials failed with 502",
                onlinePastGrace,
            ),
        ).toBe(true);
    });
});

describe("findSyncObstacle", () => {
    const longAgo = nowMs - SYNC_ERROR_GRACE_MS;

    test.each([
        ["the browser is offline", { browserOnline: false }, "network"],
        ["a request was just cut", { downloadError: "TypeError: Failed to fetch", troubleSinceMs: nowMs - 1 }, null],
        ["the app server does not answer either", { serverAnswers: false, troubleSinceMs: nowMs - 1 }, "network"],
        ["the app connects", { connecting: true, troubleSinceMs: nowMs - 1 }, null],
        ["the network never answers", { connecting: true, troubleSinceMs: longAgo }, "network"],
        ["the data arrive", { connected: true, downloading: true }, null],
        [
            "the server just failed",
            { downloadError: "Credentials failed with 503", troubleSinceMs: nowMs - 1 },
            null,
        ],
        [
            "the server keeps failing",
            { downloadError: "Credentials failed with 503", troubleSinceMs: longAgo },
            "blocked",
        ],
        [
            "a refused upload holds the download",
            { connected: true, uploadError: "Upload failed with 500", troubleSinceMs: longAgo },
            "blocked",
        ],
        [
            "the network is back after a long cut, whose error PowerSync still reports",
            { connected: true, downloadError: "TypeError: Failed to fetch", troubleSinceMs: longAgo },
            null,
        ],
    ] as const)("when %s", (_case, overrides, expected) => {
        expect(findSyncObstacle(snapshot(overrides), nowMs)).toBe(expected);
    });
});
