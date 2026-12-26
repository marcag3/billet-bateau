import * as Sentry from "@sentry/vue";
import { createApp } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initSentry } from "../sentry";

const TOKEN = "aB3".repeat(21) + "Z";
const EMAIL = "guest@example.com";

let sent: string[];

/** Starts the real SDK, and keeps what it would have sent. */
function startSentry(): void {
    initSentry(createApp({}));
    vi.spyOn(Sentry.getClient()!.getTransport()!, "send").mockImplementation(async (envelope) => {
        sent.push(JSON.stringify(envelope));
        return {};
    });
}

async function reported(): Promise<string> {
    await Sentry.flush();
    return sent.join("\n");
}

beforeEach(() => {
    sent = [];
    vi.stubEnv("VITE_SENTRY_DSN", "https://public@sentry.invalid/1");
    // Without a function that looks native, the SDK takes the one of an iframe, which happy-dom refuses to load.
    vi.stubGlobal(
        "fetch",
        Object.assign(vi.fn(), { toString: () => "function fetch() { [native code] }" }),
    );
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
        ["attendance", `/bookings/confirm/${TOKEN}?lang=fr`, "/bookings/confirm/[Filtered]?lang=fr"],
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

        expect(report).toContain('"type":"event"');
        expect(report).toContain(`"url":"${window.location.origin}${masked}"`);
        expect(report).not.toContain(TOKEN);
        expect(report).not.toContain(EMAIL);
        expect(report).not.toContain(encodeURIComponent(EMAIL));
        expect(report).not.toContain(encodeURIComponent(encodeURIComponent(EMAIL)));
    });

    it("keeps the release and the names of the built files", async () => {
        const release = "9f269c2d1b7a4c3e8f5061728394a5b6c7d8e9f0";
        vi.stubEnv("VITE_SENTRY_RELEASE", release);
        startSentry();
        const error = new Error("Broken");
        error.stack = "Error: Broken\n    at open (https://example.com/build/assets/auth.store-SNjKHijX.js:12:3)";
        Sentry.captureException(error);

        const report = await reported();

        expect(report).toContain(release);
        expect(report).toContain("auth.store-SNjKHijX.js");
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
