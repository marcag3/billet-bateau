import { flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapAppPowerSync, eraseOwedLocalData, teardownAppPowerSync } from "../../powersync/bootstrap";
import { isServerUnreachable, SessionChangedError } from "../../services/http.client";
import { AUTH_MARKER_STORAGE_KEY, recordSessionChange } from "../../store/auth-marker";
import { SESSION_TIMEOUT_MS, SIGN_OUT_TIMEOUT_MS, useAuthStore } from "../../store/auth.store";

vi.mock("../../powersync/bootstrap", () => ({
    bootstrapAppPowerSync: vi.fn(async () => undefined),
    eraseOwedLocalData: vi.fn(async () => undefined),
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

describe("the erasure that a sign-out owes, at a start", () => {
    it("comes before the app says who is signed in", async () => {
        let erase: () => void = () => undefined;
        vi.mocked(eraseOwedLocalData).mockReturnValueOnce(new Promise((resolve) => (erase = () => resolve())));
        const start = coldStart(signedInAs("user-a"));
        await flushPromises();
        expect(useAuthStore().isInitialized).toBe(false);
        expect(useAuthStore().isAuthenticated).toBe(false);

        erase();

        expect((await start).isAuthenticated).toBe(true);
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

describe("another tab", () => {
    /** What the other tab leaves in the storage, which this tab then hears of. */
    const setMarker = (userId: string | null): void =>
        userId === null
            ? window.localStorage.removeItem(AUTH_MARKER_STORAGE_KEY)
            : window.localStorage.setItem(AUTH_MARKER_STORAGE_KEY, userId);

    async function openTabOf(id: string) {
        await useDeviceAs(id);

        return coldStart(signedInAs(id));
    }

    it.each([
        ["the server confirms it", status(401)],
        ["the server does not answer this tab", noNetwork],
    ])("learned that the session expired, and this one asks to sign in again too: %s", async (_name, answer) => {
        const auth = await openTabOf("user-a");

        session = answer;
        setMarker(null);
        await auth.followOtherTabs();

        expect(auth.requiresReauthentication).toBe(true);
        expect(teardownAppPowerSync).not.toHaveBeenCalled();
    });

    it("signed in again: this one no longer asks", async () => {
        const auth = await openTabOf("user-a");
        auth.markAuthExpired();

        session = signedInAs("user-a");
        setMarker("user-a");
        await auth.followOtherTabs();

        expect(auth.requiresReauthentication).toBe(false);
        expect(auth.localUserId()).toBe("user-a");
        expect(bootstrapAppPowerSync).toHaveBeenCalledOnce();
    });

    it("signed in as someone else: this one sends nothing before it has opened the data of that person", async () => {
        const auth = await openTabOf("user-a");
        let answer: (response: Response) => void = () => undefined;

        session = () => new Promise((resolve) => (answer = resolve));
        setMarker("user-b");
        const following = auth.followOtherTabs();
        // The connector asks the server before each exchange while this holds.
        expect(auth.isAuthenticated).toBe(false);
        expect(auth.offlineOwnerId).toBe("user-a");

        answer(await signedInAs("user-b")());
        await following;

        expect(auth.localUserId()).toBe("user-b");
        expect(bootstrapAppPowerSync).toHaveBeenCalledOnce();
    });

    it("changes nothing for a tab where nobody is signed in, or for the same person", async () => {
        const auth = await openTabOf("user-a");
        vi.mocked(fetch).mockClear();
        await auth.followOtherTabs();

        const signedOut = await coldStart(status(401));
        vi.mocked(fetch).mockClear();
        setMarker("user-b");
        await signedOut.followOtherTabs();

        expect(fetch).not.toHaveBeenCalled();
        expect(signedOut.requiresReauthentication).toBe(false);
    });

    /** Two tabs of the same person: the first signs out, and the second has not heard of it yet. */
    async function signOutElsewhere() {
        const thisTab = await openTabOf("user-a");
        const otherTab = await coldStart(signedInAs("user-a"));
        session = signOutServer({});
        await otherTab.logout();
        vi.mocked(teardownAppPowerSync).mockClear();
        vi.mocked(fetch).mockClear();

        return { thisTab, otherTab };
    }

    function expectClosedBySignOut(tab: ReturnType<typeof useAuthStore>): void {
        expect(tab.isClosedByOtherTab).toBe(true);
        expect(tab.requiresReauthentication).toBe(false);
        expect(tab.localUserId()).toBeNull();
        // The tab that signed out erases the data: this one could erase those of the next person.
        expect(teardownAppPowerSync).toHaveBeenCalledExactlyOnceWith();
    }

    it("signed out: this one closes too, without the server, and does not say that the session expired", async () => {
        const { thisTab, otherTab } = await signOutElsewhere();

        await thisTab.followOtherTabs();

        expectClosedBySignOut(thisTab);
        expect(fetch).not.toHaveBeenCalled();
        expect(otherTab.isClosedByOtherTab).toBe(false);
        vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
        expect(thisTab.canAccessProtectedRoute()).toBe(false);
    });

    it("signed out, and this one learns it from a refusal of the server", async () => {
        const { thisTab } = await signOutElsewhere();

        thisTab.markAuthExpired();

        expectClosedBySignOut(thisTab);
    });

    it("signed out, and this one learns it after a refusal of the server", async () => {
        const thisTab = await openTabOf("user-a");
        const otherTab = await coldStart(signedInAs("user-a"));
        thisTab.markAuthExpired();
        session = signOutServer({});
        await otherTab.logout();
        vi.mocked(teardownAppPowerSync).mockClear();

        await thisTab.followOtherTabs();

        expectClosedBySignOut(thisTab);
    });

    it("signed out, and this one learns it late, after another start of the app", async () => {
        const { thisTab } = await signOutElsewhere();
        await coldStart(status(401));

        await thisTab.followOtherTabs();

        expectClosedBySignOut(thisTab);
    });

    it("signed out, then in again: this one opens again", async () => {
        const { thisTab, otherTab } = await signOutElsewhere();
        await thisTab.followOtherTabs();

        session = signedInAs("user-b");
        await otherTab.login({ email: "user-b@example.com", password: "secret" });
        vi.mocked(bootstrapAppPowerSync).mockClear();
        await thisTab.followOtherTabs();

        expect(thisTab.localUserId()).toBe("user-b");
        expect(thisTab.isClosedByOtherTab).toBe(false);
        expect(bootstrapAppPowerSync).toHaveBeenCalledOnce();
    });

    it("could not sign out: this one stays open", async () => {
        const thisTab = await openTabOf("user-a");
        const otherTab = await coldStart(signedInAs("user-a"));
        session = noNetwork;
        await expect(otherTab.logout()).rejects.toSatisfy(isServerUnreachable);

        await thisTab.followOtherTabs();

        expect(thisTab.isAuthenticated).toBe(true);
        expect(teardownAppPowerSync).not.toHaveBeenCalled();
    });

    it("cannot be heard without the storage of the browser: this one asks nothing and stays open", async () => {
        vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
            throw new DOMException("Blocked", "SecurityError");
        });
        const auth = await coldStart(signedInAs("user-a"));
        vi.mocked(fetch).mockClear();
        session = noNetwork;

        await auth.followOtherTabs();

        expect(fetch).not.toHaveBeenCalled();
        expect(auth.isAuthenticated).toBe(true);
        // Leaves no trace for the next test.
        auth.markAuthExpired();
    });

    it("signed in as someone else, and a request of the person before is refused: the new session stays", async () => {
        const thisTab = await openTabOf("user-a");
        await coldStart(signedInAs("user-b"));

        await thisTab.followRefusal();

        expect(window.localStorage.getItem(AUTH_MARKER_STORAGE_KEY)).toBe("user-b");
        expect(thisTab.localUserId()).toBe("user-b");
        expect(thisTab.requiresReauthentication).toBe(false);
    });
});

describe("an answer about the session before", () => {
    /** The first answer to « who is signed in? » waits for `answer()`. The next ones come from `session`. */
    function holdNextAnswer(): (response: Answer) => Promise<void> {
        let send: (response: Response) => void = () => undefined;
        session = () => new Promise((resolve) => (send = resolve));

        return async (response) => send(await response());
    }

    async function signOutIn(tab: ReturnType<typeof useAuthStore>): Promise<void> {
        session = signOutServer({});
        await tab.logout();
    }

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ["Date"] });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("does not open the app again when another tab signed out while this one started", async () => {
        await useDeviceAs("user-a");
        const otherTab = await coldStart(signedInAs("user-a"));
        const answer = holdNextAnswer();
        const start = coldStart(session);
        await flushPromises();

        await signOutIn(otherTab);
        await answer(signedInAs("user-a"));
        const auth = await start;

        expect(auth.isAuthenticated).toBe(false);
        expect(auth.canAccessProtectedRoute()).toBe(false);
        expect(auth.isClosedByOtherTab).toBe(true);
        expect((await coldStart(status(401))).requiresReauthentication).toBe(false);
        expect(window.localStorage.getItem(AUTH_MARKER_STORAGE_KEY)).toBe("signed-out");
    });

    it("does not open an expired tab again when another one signed out", async () => {
        await useDeviceAs("user-a");
        const otherTab = await coldStart(signedInAs("user-a"));
        const thisTab = await coldStart(signedInAs("user-a"));
        thisTab.markAuthExpired();
        const answer = holdNextAnswer();
        const check = thisTab.verifySession();

        await signOutIn(otherTab);
        await answer(signedInAs("user-a"));

        await expect(check).resolves.toBe(false);
        expect(thisTab.isAuthenticated).toBe(false);
        expect(thisTab.requiresReauthentication).toBe(false);
        expect(bootstrapAppPowerSync).not.toHaveBeenCalled();
    });

    it("does not say that the session expired when the same person signed out and in again", async () => {
        await useDeviceAs("user-a");
        const otherTab = await coldStart(signedInAs("user-a"));
        const thisTab = await coldStart(signedInAs("user-a"));
        const answer = holdNextAnswer();
        const check = thisTab.verifySession();

        await signOutIn(otherTab);
        vi.setSystemTime(Date.now() + 5_000);
        session = signedInAs("user-a");
        await otherTab.login({ email: "user-a@example.com", password: "secret" });
        await answer(status(401));

        await expect(check).resolves.toBe(true);
        expect(thisTab.requiresReauthentication).toBe(false);
        expect(window.localStorage.getItem(AUTH_MARKER_STORAGE_KEY)).toBe("user-a");
    });
});

describe("a sign-out that is still waiting when someone signs in from another tab", () => {
    /** The answer to the sign-out waits for `answer()`, even when nobody waits for it any more. */
    async function signOutSlowly() {
        await useDeviceAs("user-a");
        const otherTab = await coldStart(signedInAs("user-a"));
        const thisTab = await coldStart(signedInAs("user-a"));
        let send: (response: Response) => void = () => undefined;
        let isAsked = false;
        session = signOutServer({
            logout: () => {
                isAsked = true;

                return new Promise((resolve) => (send = resolve));
            },
        });
        const signOut = thisTab.logout();
        await vi.waitFor(() => expect(isAsked).toBe(true));

        return { thisTab, otherTab, signOut, answer: async (response: Answer) => send(await response()) };
    }

    async function signInElsewhere(otherTab: ReturnType<typeof useAuthStore>, id: string): Promise<void> {
        session = signedInAs(id);
        await otherTab.login({ email: `${id}@example.com`, password: "secret" });
        vi.mocked(bootstrapAppPowerSync).mockClear();
    }

    const marker = () => window.localStorage.getItem(AUTH_MARKER_STORAGE_KEY);

    it.each([
        ["the server closed the session before", noContent],
        ["the server refuses to close the session of the next person", status(409)],
    ])("erases nothing of the next person, and follows them: %s", async (_name, response) => {
        const { thisTab, otherTab, signOut, answer } = await signOutSlowly();

        await signInElsewhere(otherTab, "user-b");
        await answer(response);
        await signOut;

        expect(marker()).toBe("user-b");
        expect(thisTab.localUserId()).toBe("user-b");
        expect(bootstrapAppPowerSync).toHaveBeenCalledOnce();
        expect(teardownAppPowerSync).not.toHaveBeenCalled();
    });

    it("says that it failed when the same person is at work again, and stays open", async () => {
        const { thisTab, otherTab, signOut, answer } = await signOutSlowly();
        const failure = signOut.catch((error: unknown) => error);

        await signInElsewhere(otherTab, "user-a");
        await answer(noContent);

        expect(await failure).toBeInstanceOf(SessionChangedError);
        expect(marker()).toBe("user-a");
        expect(thisTab.isAuthenticated).toBe(true);
        expect(teardownAppPowerSync).not.toHaveBeenCalled();
    });

    it("says that it failed when the server refuses for someone else, and the network goes before it says who", async () => {
        const { thisTab, signOut, answer } = await signOutSlowly();
        const failure = signOut.catch((error: unknown) => error);

        session = noNetwork;
        await answer(status(409));

        expect(await failure).toSatisfy(isServerUnreachable);
        expect(thisTab.localUserId()).toBe("user-a");
        expect(teardownAppPowerSync).not.toHaveBeenCalled();
    });

    it("ends as a sign-out when a guest changed the session, and the server has nobody signed in", async () => {
        const { thisTab, signOut, answer } = await signOutSlowly();

        session = signOutServer({});
        recordSessionChange();
        await answer(noContent);
        await signOut;

        expect(marker()).toBe("signed-out");
        expect(thisTab.localUserId()).toBeNull();
        expect(thisTab.requiresReauthentication).toBe(false);
        expect(teardownAppPowerSync).toHaveBeenCalledExactlyOnceWith({ clearLocalData: true });
    });

    it("closes what the person before had open when the server does not say who is signed in now", async () => {
        const { thisTab, otherTab, signOut, answer } = await signOutSlowly();

        await signInElsewhere(otherTab, "user-b");
        session = noNetwork;
        await answer(noContent);
        await signOut;

        expect(marker()).toBe("user-b");
        expect(thisTab.localUserId()).toBeNull();
        expect(thisTab.isClosedByOtherTab).toBe(true);
        expect(teardownAppPowerSync).toHaveBeenCalledExactlyOnceWith();
    });

    it("still erases the local data when another tab only learned that the session is over", async () => {
        const { thisTab, otherTab, signOut, answer } = await signOutSlowly();

        otherTab.markAuthExpired();
        await answer(noContent);
        await signOut;

        expect(marker()).toBe("signed-out");
        expect(thisTab.localUserId()).toBeNull();
        expect(teardownAppPowerSync).toHaveBeenCalledExactlyOnceWith({ clearLocalData: true });
    });

    it("leaves the erasure to the other tab when both sign out", async () => {
        const { thisTab, otherTab, signOut, answer } = await signOutSlowly();

        session = signOutServer({});
        await otherTab.logout();
        vi.mocked(teardownAppPowerSync).mockClear();
        await answer(noContent);
        await signOut;

        expect(thisTab.localUserId()).toBeNull();
        expect(teardownAppPowerSync).toHaveBeenCalledExactlyOnceWith();
    });
});

describe("a sign-in over an open session", () => {
    async function signInOverSession(answer: Answer) {
        await useDeviceAs("user-a");
        const auth = await coldStart(signedInAs("user-a"));
        session = async (url) => (String(url).endsWith("/login") ? answer() : noContent());

        return { auth, signIn: auth.login({ email: "b@example.com", password: "password" }) };
    }

    it("opens the data of the next person, whatever page they are on by then", async () => {
        const { auth, signIn } = await signInOverSession(signedInAs("user-b"));
        await signIn;

        expect(auth.localUserId()).toBe("user-b");
        expect(bootstrapAppPowerSync).toHaveBeenCalledOnce();
    });

    it.each([
        ["the same person", signedInAs("user-a")],
        ["a wrong password", status(422)],
        ["an answer that is lost", noNetwork],
    ])("leaves the open data alone after %s", async (_name, answer) => {
        const { auth, signIn } = await signInOverSession(answer);
        await signIn.catch(() => undefined);

        expect(auth.localUserId()).toBe("user-a");
        expect(bootstrapAppPowerSync).not.toHaveBeenCalled();
        expect(teardownAppPowerSync).not.toHaveBeenCalled();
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

        // An answer that comes late is about the session that ended.
        auth.markAuthExpired();
        expect(auth.requiresReauthentication).toBe(false);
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
        expect(isServerUnreachable(error)).toBe(isUnreachable);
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

        await expect(signOut).rejects.toSatisfy(isServerUnreachable);
        expect(timeout).toHaveBeenCalledWith(SIGN_OUT_TIMEOUT_MS);
        expect(auth.isAuthenticated).toBe(true);
    });

    it("asks to sign in again when the server closed the session but its answer was lost", async () => {
        await useDeviceAs("user-a");
        const auth = useAuthStore();

        session = signOutServer({ logout: noNetwork, me: status(401) });
        await expect(auth.logout()).rejects.toSatisfy(isServerUnreachable);
        await flushPromises();

        expect(auth.requiresReauthentication).toBe(true);
        expect(teardownAppPowerSync).not.toHaveBeenCalled();
    });
});

describe("the limit without the server", () => {
    const HOUR = 3_600_000;
    const DAY = 24 * HOUR;
    const start = new Date("2026-07-01T12:00:00Z").getTime();

    /** The clock of the device, which its user can also move back. */
    const setClock = (offset: number) => vi.setSystemTime(start + offset);

    function setOnline(isOnline: boolean): void {
        vi.spyOn(navigator, "onLine", "get").mockReturnValue(isOnline);
    }

    /** The app stays open: its timer checks the limit every six hours, up to this moment. */
    async function stayOpenUntil(offset: number): Promise<void> {
        while (Date.now() < start + offset) {
            vi.setSystemTime(Math.min(Date.now() + 6 * HOUR, start + offset));
            await useAuthStore().checkSessionLimit();
        }
    }

    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        setClock(0);
        await useDeviceAs("user-a");
        setOnline(false);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("opens the local data during seven days, and nothing afterwards", async () => {
        setClock(7 * DAY - HOUR);
        const before = await coldStart(noNetwork);
        expect(before.localUserId()).toBe("user-a");
        expect(before.isPastSessionLimit).toBe(false);

        setClock(7 * DAY);
        const after = await coldStart(noNetwork);
        expect(after.localUserId()).toBeNull();
        expect(after.canAccessProtectedRoute()).toBe(false);
        expect(after.isPastSessionLimit).toBe(true);
        expect(after.installRequired).toBe(false);
    });

    it.each([
        ["a bad gateway", status(502)],
        ["a captive portal", captivePortal],
    ])("does not take an answer for a confirmation: %s", async (_name, answer) => {
        setOnline(true);
        setClock(6 * DAY);
        await coldStart(answer);

        setClock(7 * DAY);
        expect((await coldStart(answer)).isPastSessionLimit).toBe(true);
    });

    it("counts from the first start on a device that has no recorded date", async () => {
        window.localStorage.removeItem("app.sessionConfirmation");
        setClock(30 * DAY);
        expect((await coldStart(noNetwork)).localUserId()).toBe("user-a");

        setClock(36 * DAY);
        expect((await coldStart(noNetwork)).localUserId()).toBe("user-a");

        setClock(37 * DAY);
        expect((await coldStart(noNetwork)).isPastSessionLimit).toBe(true);
    });

    it("starts again from zero when the server confirms the session", async () => {
        setClock(6 * DAY);
        await coldStart(signedInAs("user-a"));

        setClock(12 * DAY);
        const auth = await coldStart(noNetwork);

        expect(auth.localUserId()).toBe("user-a");
        expect(auth.sessionDeadline).toBe(start + 13 * DAY);
    });

    it("does not give another user the days of the first one", async () => {
        setClock(6 * DAY);
        await useDeviceAs("user-b");

        setClock(8 * DAY);
        expect((await coldStart(noNetwork)).localUserId()).toBe("user-b");
    });

    it("tells the deadline during the last two days, the same at each check", async () => {
        const auth = await coldStart(noNetwork);
        await stayOpenUntil(5 * DAY - HOUR);
        expect(auth.sessionDeadline).toBeNull();

        await stayOpenUntil(5 * DAY);
        expect(auth.sessionDeadline).toBe(start + 7 * DAY);
        await stayOpenUntil(5 * DAY + 17 * HOUR);
        expect(auth.sessionDeadline).toBe(start + 7 * DAY);

        setOnline(true);
        session = signedInAs("user-a");
        await auth.revalidateAfterReconnect();
        expect(auth.sessionDeadline).toBeNull();
    });

    it("warns nobody when no local data opens", async () => {
        window.localStorage.removeItem(OWNER_KEY);
        setOnline(true);
        setClock(6 * DAY);

        const auth = await coldStart(noNetwork);

        expect(auth.canAccessProtectedRoute()).toBe(false);
        expect(auth.sessionDeadline).toBeNull();
    });

    it("closes an app that stayed open, without erasing anything", async () => {
        const auth = await coldStart(noNetwork);
        await stayOpenUntil(7 * DAY);

        expect(auth.isPastSessionLimit).toBe(true);
        expect(auth.canAccessProtectedRoute()).toBe(false);
        expect(auth.localUserId()).toBeNull();
        expect(teardownAppPowerSync).toHaveBeenCalledExactlyOnceWith();
        expect(window.localStorage.getItem(OWNER_KEY)).toBe("user-a");
    });

    it("also closes an app whose session had expired, and that stayed open", async () => {
        const auth = await coldStart(noNetwork);
        session = status(401);
        await auth.revalidateAfterReconnect();
        expect(auth.requiresReauthentication).toBe(true);

        await stayOpenUntil(7 * DAY);

        expect(auth.isPastSessionLimit).toBe(true);
        expect(auth.canAccessProtectedRoute()).toBe(false);
    });

    it("asks the server before it closes an app that slept", async () => {
        const auth = await coldStart(noNetwork);
        setOnline(true);
        session = signedInAs("user-a");

        setClock(9 * DAY);
        await auth.checkSessionLimit();

        expect(auth.isAuthenticated).toBe(true);
        expect(teardownAppPowerSync).not.toHaveBeenCalled();
    });

    it("closes when the network is there but the server does not answer in time", async () => {
        const auth = await coldStart(noNetwork);
        setOnline(true);
        session = silence;
        const expiry = new AbortController();
        vi.spyOn(AbortSignal, "timeout").mockReturnValue(expiry.signal);
        vi.useFakeTimers();
        setClock(9 * DAY);

        const check = auth.checkSessionLimit();
        await vi.advanceTimersByTimeAsync(SESSION_TIMEOUT_MS);
        await check;
        expiry.abort();
        await flushPromises();

        expect(auth.isPastSessionLimit).toBe(true);
    });

    it("confirms the session from time to time while the app stays open online", async () => {
        const auth = await coldStart(signedInAs("user-a"));
        setOnline(true);
        await stayOpenUntil(20 * DAY);
        setOnline(false);
        await stayOpenUntil(24 * DAY);

        expect(auth.isAuthenticated).toBe(true);
        expect(auth.sessionDeadline).toBeNull();
    });

    it("does not give back the past days when the clock is moved back", async () => {
        await coldStart(noNetwork);
        await stayOpenUntil(6 * DAY);
        setClock(0);
        expect((await coldStart(noNetwork)).localUserId()).toBe("user-a");

        await stayOpenUntil(DAY);
        expect(useAuthStore().isPastSessionLimit).toBe(true);

        setClock(0);
        expect((await coldStart(noNetwork)).isPastSessionLimit).toBe(true);
    });

    it("counts seven days when the clock was ahead at the confirmation", async () => {
        setClock(365 * DAY);
        await coldStart(signedInAs("user-a"));
        setClock(0);
        const auth = await coldStart(noNetwork);
        expect(auth.localUserId()).toBe("user-a");

        await stayOpenUntil(6 * DAY);
        expect(auth.isPastSessionLimit).toBe(false);
        await stayOpenUntil(7 * DAY);
        expect(auth.isPastSessionLimit).toBe(true);
    });

    it("follows the confirmation of another tab", async () => {
        const thisTab = await coldStart(noNetwork);
        setClock(6 * DAY);
        await coldStart(signedInAs("user-a"));

        setClock(8 * DAY);
        await thisTab.checkSessionLimit();

        expect(thisTab.isPastSessionLimit).toBe(false);
        expect(thisTab.sessionDeadline).toBeNull();
    });

    it("opens again without a password when the server confirms the session", async () => {
        setClock(8 * DAY);
        const auth = await coldStart(noNetwork);
        setOnline(true);
        session = signedInAs("user-a");

        await auth.checkSessionLimit();

        expect(auth.isPastSessionLimit).toBe(false);
        expect(auth.localUserId()).toBe("user-a");
        expect(auth.canAccessProtectedRoute()).toBe(true);
        expect(bootstrapAppPowerSync).toHaveBeenCalledOnce();
    });

    it("stays closed when the server ended the session, and forgets the limit at the next sign-in", async () => {
        setClock(8 * DAY);
        const auth = await coldStart(noNetwork);
        setOnline(true);
        session = status(401);
        await auth.checkSessionLimit();
        expect(auth.isPastSessionLimit).toBe(true);
        expect(auth.requiresReauthentication).toBe(false);

        auth.markAuthenticated({ id: "user-a" });
        expect(auth.isPastSessionLimit).toBe(false);
        expect(auth.canAccessProtectedRoute()).toBe(true);
    });

    it("works without the storage of the browser", async () => {
        vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
            throw new DOMException("Blocked", "SecurityError");
        });
        const auth = await coldStart(signedInAs("user-a"));
        expect(auth.isAuthenticated).toBe(true);

        await stayOpenUntil(6 * DAY);
        expect(auth.isPastSessionLimit).toBe(false);
        await stayOpenUntil(7 * DAY);
        expect(auth.isPastSessionLimit).toBe(true);
    });
});
