import * as Sentry from "@sentry/vue";
import { createApp, h } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportPowerSyncError } from "../powersync/sentry-report";
import { initSentry } from "../sentry";

const TOKEN = "aB3".repeat(21) + "Z";
const EMAIL = "guest@example.com";

let sent: string[];

/**
 * Without a function that looks native, the SDK takes the one of an iframe, which happy-dom refuses to load. It keeps
 * the first one that it finds, so all the tests share it.
 */
const browserFetch = Object.assign(vi.fn<typeof fetch>(), { toString: () => "function fetch() { [native code] }" });

/** Starts the real SDK, and keeps what it would have sent. */
function startSentry(app = createApp({})): void {
    initSentry(app);
    vi.spyOn(Sentry.getClient()!.getTransport()!, "send").mockImplementation(async (envelope) => {
        sent.push(JSON.stringify(envelope));
        return {};
    });
}

async function reported(): Promise<string> {
    await Sentry.flush();
    return sent.join("\n");
}

/** What a report says around this text, else null: a whole report would fill the screen when a test fails. */
function around(report: string, text: string): string | null {
    const start = report.indexOf(text);

    return start === -1 ? null : report.slice(Math.max(0, start - 100), start + text.length + 100);
}

beforeEach(() => {
    sent = [];
    vi.stubEnv("VITE_SENTRY_DSN", "https://public@sentry.invalid/1");
    browserFetch.mockReset();
    vi.stubGlobal("fetch", browserFetch);
});

afterEach(async () => {
    await Sentry.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    window.history.replaceState({}, "", "/");
});

describe("addresses that carry a token", () => {
    it.each([
        ["invitation", `/app/invite/${TOKEN}`, "/app/invite/[Filtered]"],
        ["change of email", `/app/confirm-email/${TOKEN}`, "/app/confirm-email/[Filtered]"],
        ["cancellation", `/bookings/cancel/${TOKEN}`, "/bookings/cancel/[Filtered]"],
        ["attendance", `/bookings/confirm/${TOKEN}?lang=fr`, "/bookings/confirm/[Filtered]?lang=[Filtered]"],
        [
            "password reset",
            `/app/reset-password?token=${TOKEN}&email=${encodeURIComponent(EMAIL)}`,
            "/app/reset-password?token=[Filtered]&email=[Filtered]",
        ],
        ["customer link", `/customer/link#${TOKEN}`, "/customer/link"],
    ])("reports an error of the %s page without its token", async (_page, address, masked) => {
        const url = window.location.origin + address;
        startSentry();
        window.history.pushState({}, "", address);
        vi.spyOn(document, "referrer", "get").mockReturnValue(url);
        Sentry.addBreadcrumb({ category: "fetch", type: "http", data: { method: "POST", url: `${url}/accept` } });
        Sentry.addBreadcrumb({ category: "console", message: `Opened ${url}`, data: { arguments: [url] } });

        const error = new Error(`Request to ${url} failed`);
        error.stack = `Error: failed\n    at open (${url}:12:3)`;
        Sentry.captureException(error, {
            extra: { returnTo: `/app/login?redirect=${encodeURIComponent(address)}` },
            contexts: { vue: { propsData: { token: TOKEN } } },
        });

        const report = await reported();

        expect(around(report, '"type":"event"')).not.toBeNull();
        expect(around(report, `"url":"${window.location.origin}${masked}"`)).not.toBeNull();
        expect(around(report, TOKEN)).toBeNull();
        expect(around(report, EMAIL)).toBeNull();
        expect(around(report, encodeURIComponent(EMAIL))).toBeNull();
        expect(around(report, encodeURIComponent(encodeURIComponent(EMAIL)))).toBeNull();
    });

    it("keeps the release and the names of the built files", async () => {
        const release = "9f269c2d1b7a4c3e8f5061728394a5b6c7d8e9f0";
        vi.stubEnv("VITE_SENTRY_RELEASE", release);
        startSentry();
        const error = new Error("Broken");
        error.stack = `Error: Broken\n    at open (${window.location.origin}/build/assets/auth.store-SNjKHijX.js:12:3)`;
        Sentry.captureException(error);

        const report = await reported();

        expect(around(report, release)).not.toBeNull();
        expect(around(report, "auth.store-SNjKHijX.js")).not.toBeNull();
    });
});

describe("the signed address of an upload", () => {
    const STORAGE = "https://account.r2.cloudflarestorage.com";
    const SIGNED =
        `${STORAGE}/app/programs/lighthouse.jpg?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAEXAMPLE%2F20261227` +
        `&X-Amz-SignedHeaders=host&X-Amz-Signature=${"0f".repeat(32)}`;

    it.each([
        ["left out by default", undefined],
        ["left out when personal data is collected", "true"],
    ])("is %s, but not the storage nor its answer", async (_case, collected) => {
        vi.stubEnv("VITE_SENTRY_SEND_DEFAULT_PII", collected);
        startSentry();
        Sentry.addBreadcrumb({
            category: "fetch",
            type: "http",
            data: { method: "PUT", url: SIGNED, status_code: 403 },
        });
        Sentry.addBreadcrumb({ category: "console", message: `Failed to fetch '${SIGNED}', again` });

        const error = new Error(`The storage refused the image: HTTP 403 AccessDenied (${SIGNED})`);
        error.stack = `Error: refused\n    at put (${SIGNED}:12:3)`;
        Sentry.captureException(error, {
            extra: { target: new URL(SIGNED), returnTo: `/app/login?redirect=${encodeURIComponent(SIGNED)}` },
            contexts: { vue: { propsData: { address: encodeURIComponent(SIGNED) } } },
        });

        const report = await reported();

        expect(around(report, `{"method":"PUT","url":"${STORAGE}/[Filtered]","status_code":403}`)).not.toBeNull();
        expect(around(report, "The storage refused the image: HTTP 403 AccessDenied")).not.toBeNull();
        expect(around(report, '"returnTo":"/app/login?redirect=[Filtered]"')).not.toBeNull();
        expect(around(report, "AKIAEXAMPLE")).toBeNull();
        expect(around(report, "X-Amz-Credential")).toBeNull();
        expect(around(report, "programs/lighthouse")).toBeNull();
    });
});

describe("an error of PowerSync", () => {
    type SentEvent = {
        exception: { values: { type: string; value: string; stacktrace?: { frames: { filename: string }[] } }[] };
        fingerprint: string[];
        extra: Record<string, unknown>;
    };

    async function reportedEvent(): Promise<SentEvent> {
        await Sentry.flush();
        const [, items] = JSON.parse(sent.at(-1)!) as [unknown, [unknown, SentEvent][]];

        return items[0]![1];
    }

    it("is named after what failed and why, with the stack of the worker", async () => {
        startSentry();
        reportPowerSyncError("Sync error", {
            name: "ConnectionClosedError",
            message: "Called operation on closed remote",
            stack: `ConnectionClosedError: Called operation on closed remote\n    at control (${window.location.origin}/build/assets/worker-DY3Ko4ED.js:12:3)`,
        });

        const { exception, fingerprint } = await reportedEvent();
        const [failure] = exception.values;

        expect(failure.type).toBe("PowerSyncError");
        expect(failure.value).toBe("Sync error: ConnectionClosedError: Called operation on closed remote");
        expect(failure.stacktrace?.frames.map(({ filename }) => filename)).toEqual([
            `${window.location.origin}/build/assets/worker-DY3Ko4ED.js`,
        ]);
        expect(fingerprint).toEqual(["PowerSyncError", failure.value]);
    });

    it("has the same title for the same cause, without the address, the email or the id in its text", async () => {
        startSentry();
        reportPowerSyncError(
            "Sync error",
            new Error(
                `Refused 01HQABCDEFGHJKMNPQRSTVWXYZ of ${EMAIL} at https://sync.example.com/sync/stream?token=${TOKEN} with 403\nmore`,
            ),
            { connected: false },
        );

        const { exception, extra } = await reportedEvent();

        expect(exception.values[0].value).toBe("Sync error: Refused <id> of <email> at <address> with 403");
        expect(extra).toEqual({ connected: false });
    });

    it("needs no cause", async () => {
        startSentry();
        reportPowerSyncError("Sync error", undefined);

        expect((await reportedEvent()).exception.values[0].value).toBe("Sync error");
    });
});

describe("the debug id of a script of a worker", () => {
    const DEBUG_ID = "3a21b64d-f48d-49f3-a349-da3a11625130";
    let served = 0;

    async function reportedImages(answer: () => Promise<Response>): Promise<{ address: string; images: unknown }> {
        vi.stubGlobal("fetch", vi.fn(answer));
        startSentry();
        const address = `${window.location.origin}/build/assets/worker-${served++}.js`;
        for (const failure of ["Sync error", "Upload error"]) {
            reportPowerSyncError(failure, { message: "Closed", stack: `Error: Closed\n    at control (${address}:12:3)` });
        }
        await Sentry.flush();

        expect(sent).toHaveLength(2);
        expect(fetch).toHaveBeenCalledExactlyOnceWith(address, expect.anything());
        const [, [[, event]]] = JSON.parse(sent[1]!) as [unknown, [[unknown, { debug_meta?: { images: unknown } }]]];

        return { address, images: event.debug_meta?.images };
    }

    it("is read in the script, which the page did not run", async () => {
        const { address, images } = await reportedImages(async () => new Response(`e="sentry-dbid-${DEBUG_ID}";`));

        expect(images).toEqual([{ type: "sourcemap", code_file: address, debug_id: DEBUG_ID }]);
    });

    it.each([
        ["does not load", () => Promise.reject(new TypeError("Failed to fetch"))],
        ["is no longer on the server", async () => new Response("Not found", { status: 404 })],
    ])("is left out when the script %s", async (_case, answer) => {
        expect((await reportedImages(answer)).images).toBeUndefined();
    });
});

describe("the name of a guest", () => {
    const GUEST = "Marie Tremblay";

    it("is left out of the error of the component that shows it", async () => {
        const GuestCard = {
            name: "GuestCard",
            props: ["guest"],
            render: () => null,
            mounted: () => {
                throw new Error("Broken");
            },
        };
        const app = createApp({ render: () => h(GuestCard, { guest: GUEST }) });
        startSentry(app);
        expect(() => app.mount(document.createElement("div"))).toThrow("Broken");
        await vi.waitFor(() => expect(sent.join()).toContain('"type":"event"'));

        const report = await reported();

        expect(around(report, '"componentName":"<GuestCard>"')).not.toBeNull();
        expect(around(report, GUEST)).toBeNull();
    });

    it("is left out of the last clicks, which read the name of the button", async () => {
        startSentry();
        const button = document.createElement("button");
        button.className = "board";
        button.title = `Embarquer ${GUEST}`;
        button.ariaLabel = `Embarquer ${GUEST}, départ de 9 h`;
        document.body.append(button);
        button.click();
        Sentry.captureException(new Error("Broken"));

        const report = await reported();

        expect(around(report, "button.board")).not.toBeNull();
        expect(around(report, GUEST)).toBeNull();
    });
});

describe("an error without network", () => {
    /** What the SDK uses of IndexedDB, with the envelopes that it keeps there. */
    function stubIndexedDb(): Map<number, string> {
        const kept = new Map<number, string>();
        const request = (result?: unknown) => {
            const made: { result: unknown; onsuccess?: () => void } = { result };
            queueMicrotask(() => made.onsuccess?.());

            return made;
        };
        const store = {
            getAllKeys: () => request([...kept.keys()].sort((a, b) => a - b)),
            get: (key: number) => request(kept.get(key)),
            put: (envelope: string, key: number) => kept.set(key, envelope),
            delete: (key: number) => kept.delete(key),
            get transaction() {
                return request();
            },
        };
        vi.stubGlobal("indexedDB", { open: () => request({ transaction: () => ({ objectStore: () => store }) }) });

        return kept;
    }

    it("stays on the device without its secrets, and leaves the place to other errors rather than to sessions", async () => {
        const kept = stubIndexedDb();
        // The SDK counts sessions by release.
        vi.stubEnv("VITE_SENTRY_RELEASE", "trial");
        browserFetch.mockRejectedValue(new TypeError("Failed to fetch"));
        initSentry(createApp({}));
        Sentry.startSession();
        Sentry.captureSession();
        await vi.waitFor(() => expect(String(browserFetch.mock.calls[0]?.[1]?.body)).toContain('"type":"session"'));

        Sentry.captureException(new Error(`Refused ${window.location.origin}/app/invite/${TOKEN}`));
        await vi.waitFor(() => expect(kept.size).toBe(1));

        const [envelope] = kept.values();
        expect(around(envelope, "/app/invite/[Filtered]")).not.toBeNull();
        expect(around(envelope, TOKEN)).toBeNull();
    });

    it("stays on the device when Sentry never answers, soon enough for an app that closes", async () => {
        const kept = stubIndexedDb();
        const shortLimits: AbortController[] = [];
        vi.spyOn(AbortSignal, "timeout").mockImplementation((delay) => {
            const limit = new AbortController();
            if (delay <= 5_000) {
                shortLimits.push(limit);
            }

            return limit.signal;
        });
        browserFetch.mockImplementation(
            (_url, options) =>
                new Promise((_resolve, reject) => {
                    options?.signal?.addEventListener("abort", () => reject(options.signal?.reason));
                }),
        );
        initSentry(createApp({}));

        Sentry.captureException(new Error("Broken on a network that hangs"));
        await vi.waitFor(() => expect(String(browserFetch.mock.lastCall?.[1]?.body)).toContain("a network that hangs"));
        expect(kept.size).toBe(0);
        browserFetch.mockResolvedValue(new Response());
        shortLimits.forEach((limit) => limit.abort());

        await vi.waitFor(() => expect([...kept.values()].join()).toContain("a network that hangs"));
    });

    it("leaves at the next start, when the app closed before the network came back", async () => {
        const kept = stubIndexedDb();
        kept.set(1, '{}\n{"type":"event"}\n{"message":"The local database is damaged"}\n');
        browserFetch.mockResolvedValue(new Response());
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

        initSentry(createApp({}));
        await vi.advanceTimersByTimeAsync(10_000);
        vi.useRealTimers();

        const bodies = browserFetch.mock.calls.map(([, options]) => String(options?.body));
        expect(bodies.filter((body) => body.includes("The local database is damaged"))).toHaveLength(1);
        expect(kept.size).toBe(0);
    });
});

describe("the environment", () => {
    it.each([
        ["is the one that the image was built for", "staging", "staging"],
        ["is the mode of the build without one", "", "test"],
    ])("%s", (_case, value, environment) => {
        vi.stubEnv("VITE_SENTRY_ENVIRONMENT", value);
        startSentry();

        expect(Sentry.getClient()!.getOptions().environment).toBe(environment);
    });
});

describe("personal data", () => {
    it.each([
        ["is left out by default", undefined, false],
        ["is left out for any value but true", "1", false],
        ["is collected when asked for", "true", true],
    ])("%s", (_case, value, collected) => {
        vi.stubEnv("VITE_SENTRY_SEND_DEFAULT_PII", value);
        startSentry();

        expect(Sentry.getClient()!.getDataCollectionOptions().userInfo).toBe(collected);
    });
});
