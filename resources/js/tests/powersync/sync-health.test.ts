import { describe, expect, test } from "vitest";
import type { SyncError, SyncErrorCause } from "../../powersync/sync-error";
import {
    describeSync,
    judgeSync,
    STUCK_CHANGES_MS,
    SYNC_ERROR_GRACE_MS,
    type FailedTries,
    type SyncFacts,
    type SyncReception,
    type SyncSending,
    type SyncState,
} from "../../powersync/sync-health";
import { i18n } from "../../utilities/i18n";

const NOW = 1_700_000_000_000;
const JUST_NOW = NOW - SYNC_ERROR_GRACE_MS + 1;
const LONG_AGO = NOW - SYNC_ERROR_GRACE_MS;
const BLOCKED_SINCE = "2026-07-01T14:00:00Z";

const fault = (cause: SyncErrorCause, isFromAppServer = false): SyncError => ({
    cause,
    isFromAppServer,
    message: cause,
    original: cause,
});

/** Tries that fail for this long, and for another reason than the network for that long. */
const tries = (durationMs: number, faultMs: number | null = null): FailedTries => ({
    firstMs: NOW - durationMs,
    firstFaultMs: faultMs === null ? null : NOW - faultMs,
    lastMs: NOW,
});

const judge = (facts: Partial<SyncFacts>): SyncState =>
    judgeSync(
        {
            hasStarted: true,
            hasStartFailed: false,
            isSessionExpired: false,
            isBrowserOnline: true,
            isConnected: true,
            isConnecting: false,
            isUploading: false,
            isDownloading: false,
            hasSynced: true,
            hasUserScopeSynced: true,
            lastSyncedAt: undefined,
            downloadError: null,
            uploadError: null,
            waitingSinceMs: null,
            queueBlockedSince: null,
            troubleSinceMs: null,
            downloadFaultSinceMs: null,
            failedTries: null,
            serverAnswers: null,
            onlySyncDownSinceMs: null,
            ...facts,
        },
        NOW,
    );

describe("the state", () => {
    test.each<[string, Partial<SyncFacts>, SyncReception]>([
        ["nothing is wrong", {}, "up_to_date"],
        ["data arrive", { isDownloading: true }, "receiving"],
        ["the start is not over", { hasStarted: false }, "connecting"],
        ["the app connects", { isConnected: false, isConnecting: true, troubleSinceMs: JUST_NOW }, "connecting"],
        ["a request was just cut", { isConnected: false, downloadError: fault("network"), troubleSinceMs: JUST_NOW }, "connecting"],
        [
            "the tab that held the database just closed",
            { isConnected: false, downloadError: fault("tab_closed"), troubleSinceMs: JUST_NOW, downloadFaultSinceMs: JUST_NOW },
            "connecting",
        ],
        [
            "the stream is open again after a long cut, whose error PowerSync still reports",
            { downloadError: fault("network"), troubleSinceMs: NOW - 60_000 },
            "connecting",
        ],
        [
            "the stream opens but fails",
            { downloadError: fault("other"), troubleSinceMs: LONG_AGO, downloadFaultSinceMs: LONG_AGO },
            "failing",
        ],
        [
            "only the sync service is down",
            { isConnected: false, serverAnswers: true, downloadError: fault("network"), troubleSinceMs: LONG_AGO, downloadFaultSinceMs: LONG_AGO },
            "failing",
        ],
    ])("of the reception when %s", (_case, facts, reception) => {
        expect(judge(facts)).toMatchObject({ kind: "online", isNetworkMissing: false, reception });
    });

    const refused = fault("other", true);

    test.each<[string, Partial<SyncFacts>, SyncSending["kind"]]>([
        ["nothing waits", {}, "nothing"],
        ["changes just waited", { waitingSinceMs: NOW }, "waiting"],
        ["changes leave", { waitingSinceMs: NOW, isUploading: true }, "sending"],
        ["the server refused the queue", { waitingSinceMs: NOW, uploadError: refused, isUploading: true }, "failing"],
        ["the server does not save the queue", { waitingSinceMs: NOW, uploadError: refused, queueBlockedSince: BLOCKED_SINCE }, "blocked"],
        ["the queue left after a refusal", { uploadError: refused, queueBlockedSince: BLOCKED_SINCE }, "nothing"],
        ["a try was cut, and the next one comes", { waitingSinceMs: LONG_AGO, failedTries: tries(0) }, "sending"],
        ["it was cut with the sync service, but the app server answers", { isConnected: false, serverAnswers: true, waitingSinceMs: LONG_AGO, failedTries: tries(0) }, "sending"],
        ["everything was just cut", { isConnected: false, troubleSinceMs: JUST_NOW, waitingSinceMs: LONG_AGO, failedTries: tries(0) }, "waiting"],
        ["nothing leaves, try after try", { waitingSinceMs: LONG_AGO, isUploading: true, failedTries: tries(STUCK_CHANGES_MS) }, "failing"],
        ["the queue left after tries that failed", { failedTries: tries(STUCK_CHANGES_MS) }, "nothing"],
        ["the person has just signed in again", { waitingSinceMs: LONG_AGO, uploadError: fault("session", true) }, "waiting"],
        ["only the proxy of the server has just answered", { waitingSinceMs: LONG_AGO, uploadError: fault("gateway", true), failedTries: tries(0, 0) }, "sending"],
        ["only the proxy of the server answers for long", { waitingSinceMs: LONG_AGO, uploadError: fault("gateway", true), failedTries: tries(20_000, SYNC_ERROR_GRACE_MS) }, "failing"],
        ["the server did not save the queue, and is now behind its proxy", { waitingSinceMs: LONG_AGO, uploadError: fault("gateway", true), queueBlockedSince: BLOCKED_SINCE }, "blocked"],
        ["the sync service failed after an upload that succeeded", { uploadError: fault("other"), troubleSinceMs: LONG_AGO }, "nothing"],
        ["a new change follows that failure", { waitingSinceMs: NOW, uploadError: fault("other"), troubleSinceMs: LONG_AGO }, "waiting"],
        ["PowerSync cannot send for long", { waitingSinceMs: LONG_AGO, uploadError: fault("other"), troubleSinceMs: LONG_AGO }, "failing"],
        ["the tab that sent the changes just closed", { waitingSinceMs: JUST_NOW, uploadError: fault("tab_closed", true) }, "waiting"],
    ])("of the sending when %s", (_case, facts, kind) => {
        expect(judge(facts)).toMatchObject({ kind: "online", sending: { kind } });
    });

    test.each<[string, Partial<SyncFacts>]>([
        ["the browser is offline", { isBrowserOnline: false }],
        ["the app server does not answer either", { isConnected: false, serverAnswers: false, troubleSinceMs: JUST_NOW }],
        ["the network never answers", { isConnected: false, isConnecting: true, troubleSinceMs: LONG_AGO }],
    ])("is offline when %s, whatever failed before", (_case, facts) => {
        const failures = { waitingSinceMs: NOW, queueBlockedSince: BLOCKED_SINCE };

        expect(judge({ ...failures, ...facts })).toEqual({
            kind: "offline",
            isNetworkMissing: true,
            hasWaitingChanges: true,
            stuckSinceMs: null,
        });
    });

    test("tells that changes are stuck, except to a browser that knows it is offline", () => {
        const troubleSinceMs = NOW - STUCK_CHANGES_MS;
        const facts = { isConnected: false, serverAnswers: false, waitingSinceMs: troubleSinceMs, troubleSinceMs };

        expect(judge(facts)).toMatchObject({ stuckSinceMs: troubleSinceMs });
        expect(judge({ ...facts, waitingSinceMs: null })).toMatchObject({ stuckSinceMs: null });
        expect(judge({ ...facts, isBrowserOnline: false })).toMatchObject({ stuckSinceMs: null });
    });

    test("puts an expired session first: neither the network nor time is enough", () => {
        const everything = { isSessionExpired: true, hasStartFailed: true, waitingSinceMs: NOW, queueBlockedSince: BLOCKED_SINCE };

        expect(judge({ ...everything, isBrowserOnline: false })).toEqual({
            kind: "session_expired",
            isNetworkMissing: true,
            hasWaitingChanges: true,
        });
    });
});

const NONE: SyncSending = { kind: "nothing" };
const online = (reception: SyncReception, sending: SyncSending = NONE, hasSynced = true): SyncState => ({
    kind: "online",
    isNetworkMissing: false,
    hasSynced,
    reception,
    sending,
});
const offline = (hasWaitingChanges: boolean, stuckSinceMs: number | null = null): SyncState => ({
    kind: "offline",
    isNetworkMissing: true,
    hasWaitingChanges,
    stuckSinceMs,
});

const WAITS = "Changes are waiting to be sent";
const NOT_ARRIVING = "A technical problem keeps the server data from arriving.";
const NOT_SAVED = "The server cannot save your changes";
const NOT_SENT = "Your changes could not be sent";

/** The table of the states: the title of the header and the menu, their sentences, and the banner. */
const TABLE: [SyncState, { title: string; tone: string; alert?: string; changes?: string; banner?: boolean }][] = [
    [{ kind: "session_expired", isNetworkMissing: false, hasWaitingChanges: false }, { title: "Session expired", tone: "error", alert: "Your session expired", banner: true }],
    [{ kind: "session_expired", isNetworkMissing: true, hasWaitingChanges: true }, { title: "Session expired", tone: "error", alert: "Your session expired", changes: WAITS, banner: true }],
    [{ kind: "unavailable", isNetworkMissing: false }, { title: "Sync unavailable", tone: "error" }],
    [offline(false), { title: "Offline", tone: "neutral" }],
    [offline(true), { title: "Offline", tone: "neutral", changes: "Your changes will be sent when the network is back" }],
    [offline(true, NOW), { title: "Offline", tone: "error", changes: "Your changes are not leaving this device" }],
    [online("connecting"), { title: "Connecting…", tone: "neutral" }],
    [online("connecting", { kind: "waiting" }), { title: "Connecting…", tone: "neutral", changes: WAITS }],
    [online("connecting", { kind: "sending" }), { title: "Uploading changes…", tone: "neutral" }],
    [online("receiving"), { title: "Downloading updates…", tone: "neutral" }],
    [online("receiving", { kind: "sending" }), { title: "Uploading changes…", tone: "neutral" }],
    [online("up_to_date"), { title: "Live sync", tone: "good" }],
    [online("up_to_date", { kind: "waiting" }), { title: "Live sync", tone: "good", changes: WAITS }],
    [online("up_to_date", { kind: "sending" }), { title: "Uploading changes…", tone: "neutral" }],
    [online("up_to_date", { kind: "failing" }), { title: "Sending blocked", tone: "error", changes: NOT_SENT }],
    [online("up_to_date", { kind: "blocked", since: BLOCKED_SINCE }), { title: "Sending blocked", tone: "error", changes: NOT_SAVED }],
    [online("failing"), { title: "Saved data only", tone: "error", alert: NOT_ARRIVING }],
    [online("failing", { kind: "sending" }), { title: "Saved data only", tone: "error", alert: NOT_ARRIVING }],
    [online("failing", NONE, false), { title: "Sync blocked", tone: "error", alert: NOT_ARRIVING }],
    [online("failing", { kind: "blocked", since: BLOCKED_SINCE }), { title: "Sync blocked", tone: "error", alert: NOT_ARRIVING, changes: NOT_SAVED }],
];

describe("what each state shows", () => {
    const { t, te } = i18n.global;

    test.each(TABLE)("%o", (state, { title, tone, alert, changes, banner = false }) => {
        const view = describeSync(state);

        expect(t(view.statusKey)).toBe(title);
        expect(view.tone).toBe(tone);
        expect(view.alertKey === null ? undefined : t(view.alertKey)).toEqual(
            alert === undefined ? undefined : expect.stringContaining(alert),
        );
        expect(view.changes === null ? undefined : t(view.changes.titleKey)).toBe(changes);
        expect(view.asksToSignIn).toBe(banner);
    });

    const receptions: SyncReception[] = ["connecting", "receiving", "up_to_date", "failing"];
    const sendings: SyncSending[] = [
        NONE,
        { kind: "sending" },
        { kind: "waiting" },
        { kind: "failing" },
        { kind: "blocked", since: BLOCKED_SINCE },
    ];
    const everyState = [
        ...TABLE.map(([state]) => state),
        ...receptions.flatMap((reception) =>
            sendings.flatMap((sending) => [online(reception, sending), online(reception, sending, false)]),
        ),
    ];

    test("never says at once that the sync works and that it fails", () => {
        for (const state of everyState) {
            const view = describeSync(state);
            const saysFailure = view.alertKey !== null || (view.changes !== null && view.changes.tone !== "waiting");

            if (saysFailure) {
                expect(view, JSON.stringify(state)).toMatchObject({ tone: "error" });
                expect(view.obstacle).not.toBeNull();
            }
            if (view.tone === "good") {
                expect(view.obstacle).toBeNull();
            }
        }
    });

    test("has its texts in both languages", () => {
        for (const state of everyState) {
            const { statusKey, alertKey, changes } = describeSync(state);
            const keys = [statusKey, alertKey, changes?.labelKey, changes?.titleKey, changes?.bodyKey].filter((key) => key != null);

            for (const key of keys) {
                expect([key, te(key, "en"), te(key, "fr")]).toEqual([key, true, true]);
            }
        }
    });
});
