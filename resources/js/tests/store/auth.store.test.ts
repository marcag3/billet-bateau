import { flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapAppPowerSync, teardownAppPowerSync } from "../../powersync/bootstrap";
import { ServerUnreachableError } from "../../services/http.client";
import { SESSION_TIMEOUT_MS, SIGN_OUT_TIMEOUT_MS, useAuthStore } from "../../store/auth.store";

vi.mock("../../powersync/bootstrap", () => ({
    bootstrapAppPowerSync: vi.fn(async () => undefined),
    teardownAppPowerSync: vi.fn(async () => undefined),
}));

const OWNER_KEY = "billbateau.powersync.owner";

type Answer = () => Promise<Response>;

const signedInAs =
    (id: string): Answer =>
    async () =>
        Response.json({ user: { id, name: id, email: `${id}@example.com` } });
const status =
    (code: number): Answer =>
    async () =>
        Response.json({ message: "No." }, { status: code });
const noNetwork: Answer = async () => {
    throw new TypeError("Failed to fetch");
};
const captivePortal: Answer = async () => new Response("<html>Wi-Fi</html>");

/** Never answers, until the caller gives up. */
function silence(_url: string, init?: RequestInit): Promise<Response> {
    return new Promise((_resolve, reject) => {
        init?.signal?.throwIfAborted();
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
}

const noContent: Answer = async () => new Response(null, { status: 204 });

/** Answers each request of a sign-out in its own way. By default, the server closes the session. */
function signOutServer({
    csrf = noContent,
    logout = noContent,
    me = status(401),
}: Partial<Record<"csrf" | "logout" | "me", typeof session>>): typeof session {
    return (url, init) => {
        if (String(url).includes("csrf-cookie")) {
            return csrf(url, init);
        }

        return String(url).includes("/logout") ? logout(url, init) : me(url, init);
    };
}

let session: (url: string, init?: RequestInit) => Promise<Response>;

/** A page load: only what the device stores remains. */
async function coldStart(answer: typeof session) {
    session = answer;
    setActivePinia(createPinia());
    const auth = useAuthStore();
    await auth.initialize();

    return auth;
}

/** The device holds the local data of this user, who signed in here. */
async function useDeviceAs(id: string): Promise<void> {
    await coldStart(signedInAs(id));
    window.localStorage.setItem(OWNER_KEY, id);
}

beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal(
        "fetch",
        vi.fn((url: string, init?: RequestInit) =>
            String(url).includes("/setup/status")
                ? session === noNetwork
                    ? noNetwork()
                    : Promise.resolve(Response.json({ install_required: false }))
                : session(url, init),
        ),
    );
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    window.localStorage.clear();
});

describe("a cold start that does not reach the server", () => {
    it.each([
        ["no network", noNetwork],
        ["a bad gateway", status(502)],
        ["a server in maintenance", status(503)],
        ["a gateway timeout", status(504)],
        ["the page of a captive portal", captivePortal],
    ])("opens the app for the remembered owner: %s", async (_name, answer) => {
        await useDeviceAs("user-a");

        const auth = await coldStart(answer);

        expect(auth.canAccessProtectedRoute()).toBe(true);
        expect(auth.localUserId()).toBe("user-a");
        expect(auth.installRequired).toBe(false);
    });

    it("stops waiting for a network that never answers", async () => {
        await useDeviceAs("user-a");
        const expiry = new AbortController();
        const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(expiry.signal);

        const start = coldStart(silence);
        expiry.abort();
        const auth = await start;

        expect(timeout).toHaveBeenCalledWith(SESSION_TIMEOUT_MS);
        expect(auth.localUserId()).toBe("user-a");
    });

    it("asks the server once when several callers start the app", async () => {
        await useDeviceAs("user-a");
        vi.mocked(fetch).mockClear();
        setActivePinia(createPinia());
        const auth = useAuthStore();

        await Promise.all([auth.initialize(), auth.initialize()]);

        expect(
            vi.mocked(fetch).mock.calls.filter(([url]) => !String(url).includes("setup")),
        ).toHaveLength(1);
    });

    it("opens nobody's data on a device without a remembered owner", async () => {
        await coldStart(signedInAs("user-a"));

        const auth = await coldStart(noNetwork);

        expect(auth.localUserId()).toBeNull();
        expect(auth.canAccessProtectedRoute()).toBe(false);
    });

    it("opens nobody's data after a sign-out, even if the local data could not be erased", async () => {
        await useDeviceAs("user-a");
        session = signOutServer({});
        await useAuthStore().logout();

        const auth = await coldStart(noNetwork);

        expect(auth.localUserId()).toBeNull();
        expect(auth.canAccessProtectedRoute()).toBe(false);
    });

    it("does not open the data of another user than the last one who signed in", async () => {
        await useDeviceAs("user-a");
        await coldStart(signedInAs("user-b"));

        const auth = await coldStart(noNetwork);

        expect(auth.localUserId()).toBeNull();
        expect(auth.canAccessProtectedRoute()).toBe(false);
    });
});

describe("a session that the server ended", () => {
    it.each([401, 419])("asks to sign in on %i", async (code) => {
        await useDeviceAs("user-a");

        const auth = await coldStart(status(code));

        expect(auth.localUserId()).toBeNull();
        expect(auth.canAccessProtectedRoute()).toBe(false);
    });

    it("stays closed when the network is cut afterwards", async () => {
        await useDeviceAs("user-a");
        await coldStart(status(401));

        const auth = await coldStart(noNetwork);

        expect(auth.localUserId()).toBeNull();
        expect(auth.canAccessProtectedRoute()).toBe(false);
    });

    it("does not take a server error for a lost network", async () => {
        await useDeviceAs("user-a");

        const auth = await coldStart(status(500));

        expect(auth.localUserId()).toBeNull();
    });
});

describe("the network comes back", () => {
    it("carries on when the session belongs to the same user", async () => {
        await useDeviceAs("user-a");
        const auth = await coldStart(noNetwork);

        session = signedInAs("user-a");
        await auth.revalidateAfterReconnect();

        expect(auth.isAuthenticated).toBe(true);
        expect(auth.user?.id).toBe("user-a");
        expect(auth.requiresReauthentication).toBe(false);
        expect(bootstrapAppPowerSync).not.toHaveBeenCalled();
    });

    it("asks to sign in again when the session is gone", async () => {
        await useDeviceAs("user-a");
        const auth = await coldStart(noNetwork);

        session = status(401);
        await auth.revalidateAfterReconnect();

        expect(auth.requiresReauthentication).toBe(true);
        expect(auth.localUserId()).toBeNull();
    });

    it("starts the local data again when the session belongs to another user", async () => {
        await useDeviceAs("user-a");
        const auth = await coldStart(noNetwork);

        session = signedInAs("user-b");
        await auth.revalidateAfterReconnect();

        expect(auth.localUserId()).toBe("user-b");
        expect(bootstrapAppPowerSync).toHaveBeenCalledOnce();
    });

    it.each([
        ["no network", noNetwork],
        ["a server error", status(500)],
    ])("keeps the user working when the check itself fails: %s", async (_name, answer) => {
        await useDeviceAs("user-a");
        const auth = await coldStart(noNetwork);

        session = answer;
        await auth.revalidateAfterReconnect();

        expect(auth.localUserId()).toBe("user-a");
        expect(auth.requiresReauthentication).toBe(false);
    });
});

describe("a sign-out", () => {
    it.each([
        ["the server closed the session", noContent],
        ["the session had already expired", status(401)],
        ["the server refuses the token of a session that is gone", status(419)],
    ])("leaves nothing behind when %s", async (_name, logout) => {
        await useDeviceAs("user-a");
        const auth = useAuthStore();

        session = signOutServer({ logout });
        await auth.logout();

        expect(auth.localUserId()).toBeNull();
        expect(auth.requiresReauthentication).toBe(false);
        expect(teardownAppPowerSync).toHaveBeenCalledWith({ clearLocalData: true });
    });

    it.each([
        ["no network", { csrf: noNetwork, logout: noNetwork, me: noNetwork }, true],
        ["a network lost halfway", { logout: noNetwork, me: noNetwork }, true],
        ["a bad gateway", { logout: status(502), me: status(502) }, true],
        ["the page of a captive portal", { csrf: captivePortal, logout: captivePortal, me: captivePortal }, true],
        ["a server error", { logout: status(500), me: signedInAs("user-a") }, false],
        ["a server error at the first request", { csrf: status(500), me: signedInAs("user-a") }, false],
        ["a refused token in a live session", { logout: status(419), me: signedInAs("user-a") }, false],
    ])("changes nothing on the device after %s", async (_name, answers, isUnreachable) => {
        await useDeviceAs("user-a");
        const auth = useAuthStore();

        session = signOutServer(answers);
        const error: unknown = await auth.logout().catch((reason: unknown) => reason);
        await flushPromises();

        expect(error).toBeInstanceOf(Error);
        expect(error instanceof ServerUnreachableError).toBe(isUnreachable);
        expect(auth.isAuthenticated).toBe(true);
        expect(auth.localUserId()).toBe("user-a");
        expect(teardownAppPowerSync).not.toHaveBeenCalled();
    });

    it("gives up on a network that never answers", async () => {
        await useDeviceAs("user-a");
        const auth = useAuthStore();
        const expiry = new AbortController();
        const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(expiry.signal);

        session = silence;
        const signOut = auth.logout();
        expiry.abort();

        await expect(signOut).rejects.toBeInstanceOf(ServerUnreachableError);
        expect(timeout).toHaveBeenCalledWith(SIGN_OUT_TIMEOUT_MS);
        expect(auth.isAuthenticated).toBe(true);
    });

    it("asks to sign in again when the server closed the session but its answer was lost", async () => {
        await useDeviceAs("user-a");
        const auth = useAuthStore();

        session = signOutServer({ logout: noNetwork, me: status(401) });
        await expect(auth.logout()).rejects.toBeInstanceOf(ServerUnreachableError);
        await flushPromises();

        expect(auth.requiresReauthentication).toBe(true);
        expect(teardownAppPowerSync).not.toHaveBeenCalled();
    });
});
