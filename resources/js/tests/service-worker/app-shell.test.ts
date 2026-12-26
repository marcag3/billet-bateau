import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    respondWithShell,
    SHELL_TIMEOUT_MS,
} from "../../service-worker/app-shell";

const stored = () => new Response("stored");
const answer = (body: string, status = 200) => new Response(body, { status });
const never = () => new Promise<Response>(() => undefined);

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

async function open(
    fetchPage: () => Promise<Response>,
    matchStoredShell: () => Promise<Response | undefined> = async () => stored(),
): Promise<string> {
    const response = respondWithShell(fetchPage, matchStoredShell);
    await vi.advanceTimersByTimeAsync(SHELL_TIMEOUT_MS);

    return (await response).text();
}

describe("the page of the app", () => {
    it("comes from the server when it answers", async () => {
        expect(await open(async () => answer("fresh"))).toBe("fresh");
    });

    it.each([
        ["there is no network", () => Promise.reject(new TypeError("Failed to fetch"))],
        ["the network never answers", never],
        ["the gateway answers 502", async () => answer("down", 502)],
        ["the server is in maintenance", async () => answer("down", 503)],
        ["the gateway times out", async () => answer("down", 504)],
    ])("comes from the device when %s", async (_name, fetchPage) => {
        expect(await open(fetchPage)).toBe("stored");
    });

    it("shows other errors of the server", async () => {
        expect(await open(async () => answer("bug", 500))).toBe("bug");
    });

    it("waits for a slow server when the device holds no page", async () => {
        let arrive: (page: Response) => void = () => undefined;
        const slow = new Promise<Response>((resolve) => {
            arrive = resolve;
        });
        const response = respondWithShell(() => slow, async () => undefined);
        await vi.advanceTimersByTimeAsync(SHELL_TIMEOUT_MS);
        arrive(answer("late"));

        expect(await (await response).text()).toBe("late");
    });
});
