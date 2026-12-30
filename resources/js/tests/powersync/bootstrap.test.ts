import {
    LogLevels,
    type PowerSyncBackendConnector,
    type PowerSyncLogger,
} from "@powersync/common";
import * as Sentry from "@sentry/vue";
import { flushPromises } from "@vue/test-utils";
import { Notify } from "quasar";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    bootstrapAppPowerSync,
    countUnsentWrites,
    ERASURE_PATIENCE_MS,
    eraseOwedLocalData,
    teardownAppPowerSync,
} from "../../powersync/bootstrap";
import { OPEN_TIMEOUT_MS } from "../../powersync/open-database";
import {
    activeProgramIdRef,
    collectionRefs,
    currentUserIdRef,
    hasBootstrappedCollection,
    initialUserScopeSyncComplete,
    outboxPendingCount,
    isStartScriptMissing,
    persistenceUnavailable,
    powerSyncDbRef,
} from "../../powersync/powersync-runtime-state";
import { isDatabaseSilent, SILENCE_LIMIT_S } from "../../powersync/database-silence";
import { failedLists } from "../../powersync/failed-lists";
import { wirePowerSyncCollections } from "../../powersync/collections.registry";
import { programLoadState } from "../../powersync/program-load-state";
import { syncFacts, syncState } from "../../powersync/sync-health-state";
import { AUTH_MARKER_STORAGE_KEY, recordSignOut } from "../../store/auth-marker";
import { useAuthStore } from "../../store/auth.store";
import { createLockManager } from "../mocks/lock-manager";

const OWNER_KEY = "billbateau.powersync.owner";

const { databases, setUp } = vi.hoisted(() => ({
    databases: [] as FakeDatabase[],
    /** Changes the next database before the app uses it. */
    setUp: { next: null as null | ((db: FakeDatabase) => void) },
}));

type FakeDatabase = ReturnType<typeof createFakeDatabase>;

/** Like the real one, `close()` waits for `init()` and rejects with it. */
function createFakeDatabase(logger: PowerSyncLogger) {
    const db = {
        logger,
        signals: [] as AbortSignal[],
        /** What follows each query, by its SQL. */
        watchers: new Map<string, { onResult: (result: { array: unknown[] }) => void }>(),
        listeners: 0,
        changeStatus: (_status: unknown): void => undefined,
        init: vi.fn(async () => undefined),
        close: vi.fn(async () => db.init()),
        disconnect: vi.fn(async () => undefined),
        resolveOfflineSyncStatus: vi.fn(async () => undefined),
        /** The rows and the unsent writes go. */
        erase: vi.fn(async () => undefined),
        /** Like the real one, says that it has its sync client long before the server answers. */
        createSyncClient: (): void => undefined,
        connectionManager: {
            registerListener: ({ syncStreamCreated }: { syncStreamCreated: (sync: unknown) => void }) => {
                db.createSyncClient = () => syncStreamCreated({
                    obtainLock: vi.fn(),
                    updateSyncStatus: vi.fn(),
                    webOptions: { adapter: { control: vi.fn(), nextCrudItem: vi.fn(), updateLocalTarget: vi.fn() } },
                });
                return () => undefined;
            },
        },
        connect: vi.fn(async (_connector: PowerSyncBackendConnector) => db.createSyncClient()),
        database: {
            close: vi.fn(async () => undefined),
            readLock: vi.fn(async (): Promise<unknown> => null),
            writeLock: vi.fn(async (): Promise<unknown> => null),
            /** Each tab opens the database itself, as on a phone. */
            getConfiguration: () => ({ enableMultiTabs: false }),
        },
        triggers: { dispose: vi.fn(), createDiffTrigger: vi.fn(async (_options: unknown): Promise<unknown> => undefined) },
        writeTransaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) =>
            work({
                getAll: async () => [],
                execute: (sql: string) => (sql.includes("powersync_clear") ? db.erase() : undefined),
            })),
        execute: async () => undefined,
        currentStatus: { statusForPriority: () => ({ hasSynced: false }), forStream: () => undefined },
        getOptional: vi.fn(async (): Promise<unknown> => null),
        writeLock: vi.fn(async (_read: unknown): Promise<unknown> => null),
        registerListener: ({ statusChanged }: { statusChanged: (status: unknown) => void }) => {
            db.changeStatus = statusChanged;
            db.listeners++;
            return () => db.listeners--;
        },
        watch: (
            sql: string,
            _parameters: unknown[],
            handler: { onResult: (result: { array: unknown[] }) => void },
            options: { signal: AbortSignal },
        ) => {
            db.watchers.set(sql, handler);
            db.signals.push(options.signal);
        },
        syncStream: vi.fn((_name: string, _parameters?: unknown) => ({ subscribe: async () => ({ unsubscribe: vi.fn() }) })),
        getUploadQueueStats: vi.fn(async () => ({ count: 0 })),
        getClientId: vi.fn(async () => "device"),
        getCrudTransactions: vi.fn(async function* (): AsyncGenerator<unknown> {}),
    };

    return db;
}

vi.mock("@powersync/web", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@powersync/web")>()),
    PowerSyncDatabase: function (options: { logger: PowerSyncLogger }) {
        const db = createFakeDatabase(options.logger);
        setUp.next?.(db);
        setUp.next = null;
        databases.push(db);

        return db;
    },
}));

vi.mock("@sentry/vue", () => ({ addBreadcrumb: vi.fn(), captureException: vi.fn() }));

vi.mock("../../powersync/collections.registry", () => ({
    wirePowerSyncCollections: vi.fn(),
}));

vi.mock("quasar", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    Notify: { create: vi.fn(() => vi.fn()) },
}));

vi.mock("../../models/auth.api", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../models/auth.api")>()),
    logout: vi.fn(),
}));

Object.defineProperty(navigator, "locks", { value: createLockManager().tab("this one") });

function signIn(id: string): void {
    window.localStorage.setItem(AUTH_MARKER_STORAGE_KEY, id);
    useAuthStore().$patch({ user: { id } as never, isAuthenticated: true });
}

beforeEach(() => {
    signIn("user-a");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(async () => {
    vi.useRealTimers();
    await teardownAppPowerSync();
    databases.length = 0;
    setUp.next = null;
    window.localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.mocked(Sentry.captureException).mockClear();
});

describe("a start that fails", () => {
    it("reports the failure when the database does not open, and erases nothing", async () => {
        window.localStorage.setItem(OWNER_KEY, "user-a");
        setUp.next = (db) => db.init.mockRejectedValue(new Error("blocked"));

        await bootstrapAppPowerSync();
        await flushPromises();

        expect(persistenceUnavailable.value).toBe(true);
        expect(hasBootstrappedCollection.value).toBe(false);
        expect(databases[0].erase).not.toHaveBeenCalled();
        expect(window.localStorage.getItem(OWNER_KEY)).toBe("user-a");
        expect(databases[0].database.close).toHaveBeenCalledOnce();
        expect(databases[0].triggers.dispose).toHaveBeenCalledOnce();
        expect(isStartScriptMissing.value).toBe(false);
        expect(Sentry.captureException).toHaveBeenCalledOnce();
    });

    it("is not reported when the session ended just before, and no network tells who is signed in", async () => {
        useAuthStore().$patch({ user: null, isAuthenticated: false });
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

        await bootstrapAppPowerSync();

        expect(persistenceUnavailable.value).toBe(true);
        expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it("knows that a script of the database is missing, until it starts", async () => {
        setUp.next = (db) =>
            db.init.mockRejectedValue(
                new TypeError("Failed to fetch dynamically imported module: https://app.test/build/assets/IDBBatchAtomicVFS-abc.js"),
            );
        await bootstrapAppPowerSync();
        expect(isStartScriptMissing.value).toBe(true);

        await bootstrapAppPowerSync();
        expect(isStartScriptMissing.value).toBe(false);
    });

    it("does not wait for a worker whose script is missing", async () => {
        setUp.next = (db) =>
            db.init.mockImplementation(() => {
                db.logger.log({
                    level: 50,
                    message:
                        "Error in database or sync worker, this likely disrupts PowerSync.",
                } as never);
                return new Promise(() => undefined);
            });

        await bootstrapAppPowerSync();

        expect(persistenceUnavailable.value).toBe(true);
        expect(isStartScriptMissing.value).toBe(true);
    });

    describe("because a script of the database is missing", () => {
        const failWorker = (db: FakeDatabase): void =>
            db.logger.log({
                level: 50,
                message: "Error in database or sync worker, this likely disrupts PowerSync.",
            } as never);

        const cases: [string, boolean, (db: FakeDatabase) => void][] = [
            [
                "of its worker, which another start does not ask for again",
                true,
                (db) =>
                    db.init.mockImplementation(() => {
                        failWorker(db);
                        return new Promise(() => undefined);
                    }),
            ],
            [
                "of SQLite, which another start asks for again",
                false,
                (db) =>
                    db.init.mockRejectedValue(
                        new Error(
                            "Aborted(NetworkError: Failed to execute 'send' on 'XMLHttpRequest': Failed to load 'https://app.test/build/assets/wa-sqlite-abc.wasm'.). Build with -sASSERTIONS for more info.",
                        ),
                    ),
            ],
        ];

        it.each(cases)("is not reported without the server: %s", async (_which, needsReload, breakIt) => {
            const askServer = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
            vi.stubGlobal("fetch", askServer);
            setUp.next = breakIt;

            await bootstrapAppPowerSync();
            await flushPromises();

            expect(isStartScriptMissing.value).toBe(needsReload);
            expect(askServer).toHaveBeenCalledOnce();
            expect(Sentry.captureException).not.toHaveBeenCalled();
        });

        it.each(cases)("is reported once when the server answers, after the start said so: %s", async (_which, _needsReload, breakIt) => {
            let answer: (page: Response) => void = () => undefined;
            vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))));
            setUp.next = breakIt;

            await bootstrapAppPowerSync();
            expect(persistenceUnavailable.value).toBe(true);
            expect(Sentry.captureException).not.toHaveBeenCalled();

            answer(new Response("<html>", { headers: { "X-App-Page": "staff" } }));
            await flushPromises();
            expect(Sentry.captureException).toHaveBeenCalledOnce();
        });

        it("is not what a worker that crashes later says: that is reported without asking", async () => {
            const askServer = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
            await bootstrapAppPowerSync();
            vi.stubGlobal("fetch", askServer);

            failWorker(databases[0]);

            expect(Sentry.captureException).toHaveBeenCalledOnce();
            expect(askServer).not.toHaveBeenCalled();
        });
    });

    it("gives up on a database that never answers, and closes it if it opens later", async () => {
        vi.useFakeTimers();
        let open: () => void = () => undefined;
        const opening = new Promise<undefined>((resolve) => {
            open = () => resolve(undefined);
        });
        const closed = vi.fn();
        setUp.next = (db) => {
            db.init.mockReturnValue(opening);
            db.close.mockImplementation(() => opening.then(closed));
        };

        const start = bootstrapAppPowerSync();
        await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS);
        await start;

        expect(persistenceUnavailable.value).toBe(true);
        expect(closed).not.toHaveBeenCalled();

        open();
        await vi.advanceTimersByTimeAsync(0);
        expect(closed).toHaveBeenCalledOnce();
        expect(powerSyncDbRef.value).toBeNull();
    });

    it("leaves nothing running when the local data cannot be read", async () => {
        window.localStorage.setItem(OWNER_KEY, "user-b");
        setUp.next = (db) => db.erase.mockRejectedValue(new Error("disk full"));

        await bootstrapAppPowerSync();

        const [db] = databases;
        expect(persistenceUnavailable.value).toBe(true);
        expect(db.connect).not.toHaveBeenCalled();
        expect(db.listeners).toBe(0);
        expect(db.close).toHaveBeenCalledOnce();
    });

    it("starts once more when it is retried twice at once", async () => {
        setUp.next = (db) => db.init.mockRejectedValue(new Error("blocked"));
        await bootstrapAppPowerSync();

        await Promise.all([bootstrapAppPowerSync(), bootstrapAppPowerSync()]);

        expect(databases).toHaveLength(2);
        expect(persistenceUnavailable.value).toBe(false);
        expect(hasBootstrappedCollection.value).toBe(true);
        expect(databases[1].listeners).toBe(1);
        expect(databases[1].signals).toHaveLength(4);
    });

    it("reports the failure when the user is not known", async () => {
        useAuthStore().$patch({ user: null });
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

        await bootstrapAppPowerSync();
        vi.unstubAllGlobals();

        expect(persistenceUnavailable.value).toBe(true);
        expect(databases).toHaveLength(0);
    });
});

it("exchanges data after a retry that found out who is signed in", async () => {
    useAuthStore().$patch({ user: null, isAuthenticated: false });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ user: { id: "user-a" } })));

    await bootstrapAppPowerSync();
    const [db] = databases;
    await db.connect.mock.calls[0][0].uploadData(db as never);
    vi.unstubAllGlobals();

    expect(currentUserIdRef.value).toBe("user-a");
    expect(db.getCrudTransactions).toHaveBeenCalled();
});

it("knows that the database no longer answers, from the start to the sign-out", async () => {
    setUp.next = (db) => db.database.readLock.mockReturnValue(new Promise(() => undefined));
    await bootstrapAppPowerSync();
    vi.useFakeTimers();

    void databases[0].database.readLock();
    await vi.advanceTimersByTimeAsync(SILENCE_LIMIT_S * 1000);
    expect(isDatabaseSilent.value).toBe(true);

    await teardownAppPowerSync();
    expect(isDatabaseSilent.value).toBe(false);
});

describe("the erasure that a sign-out owes", () => {
    const owner = () => window.localStorage.getItem(OWNER_KEY);

    it("is done at the sign-out even when the database had not opened", async () => {
        setUp.next = (db) => db.init.mockRejectedValue(new Error("The file is locked."));
        window.localStorage.setItem(OWNER_KEY, "user-a");
        await bootstrapAppPowerSync();
        expect(persistenceUnavailable.value).toBe(true);

        recordSignOut();
        await teardownAppPowerSync({ clearLocalData: true });

        expect(databases[1].erase).toHaveBeenCalledOnce();
        expect(databases[1].close).toHaveBeenCalledOnce();
        expect(owner()).toBeNull();
    });

    it("is done at the next start when the sign-out could not, or the tab closed before its end", async () => {
        const fail = (db: FakeDatabase) => db.erase.mockRejectedValue(new Error("The disk failed."));
        setUp.next = fail;
        await bootstrapAppPowerSync();
        setUp.next = fail;
        recordSignOut();
        await teardownAppPowerSync({ clearLocalData: true });
        expect(owner()).toBe("user-a");
        const before = databases.length;

        await eraseOwedLocalData();
        await eraseOwedLocalData();

        expect(databases).toHaveLength(before + 1);
        expect(databases[before].erase).toHaveBeenCalledOnce();
        expect(owner()).toBeNull();
    });

    it.each([
        ["someone whose session expired", null],
        ["someone who signed in from another tab", "user-a"],
    ])("never touches the data of %s", async (_who, marker) => {
        window.localStorage.setItem(OWNER_KEY, "user-a");
        window.localStorage.removeItem(AUTH_MARKER_STORAGE_KEY);
        if (marker !== null) {
            window.localStorage.setItem(AUTH_MARKER_STORAGE_KEY, marker);
        }

        await eraseOwedLocalData();

        expect(databases).toHaveLength(0);
        expect(owner()).toBe("user-a");
    });

    it("does not hold for long a sign-out or a start when the database does not open", async () => {
        window.localStorage.setItem(OWNER_KEY, "user-a");
        recordSignOut();
        let open: () => void = () => undefined;
        setUp.next = (db) => db.init.mockReturnValueOnce(new Promise((resolve) => (open = () => resolve(undefined))));
        vi.useFakeTimers();

        const erasure = eraseOwedLocalData();
        await vi.advanceTimersByTimeAsync(ERASURE_PATIENCE_MS);
        await erasure;
        expect(owner()).toBe("user-a");

        open();
        await vi.waitFor(() => expect(owner()).toBeNull());
    });

    it("stops when someone signs in from another tab while the database opens", async () => {
        window.localStorage.setItem(OWNER_KEY, "user-a");
        recordSignOut();
        setUp.next = (db) =>
            db.init.mockImplementationOnce(async () => window.localStorage.setItem(AUTH_MARKER_STORAGE_KEY, "user-a") as undefined);

        await eraseOwedLocalData();

        expect(databases[0].erase).not.toHaveBeenCalled();
        expect(databases[0].close).toHaveBeenCalledOnce();
        expect(owner()).toBe("user-a");
    });
});

describe("a change of account during a start", () => {
    it("forgets the lists that could not load", async () => {
        await bootstrapAppPowerSync();
        failedLists.value = new Set(["trips"]);

        await teardownAppPowerSync();

        expect(failedLists.value.size).toBe(0);
    });

    it("closes and clears the database once the start is over on sign-out", async () => {
        const start = bootstrapAppPowerSync();
        recordSignOut();
        const signOut = teardownAppPowerSync({ clearLocalData: true });
        await Promise.all([start, signOut]);

        expect(databases).toHaveLength(1);
        expect(databases[0].erase).toHaveBeenCalledOnce();
        expect(databases[0].close).toHaveBeenCalledOnce();
        expect(powerSyncDbRef.value).toBeNull();
        expect(hasBootstrappedCollection.value).toBe(false);
    });

    it("erases nothing at a sign-out once someone signed in from another tab, who has the data opened", async () => {
        await bootstrapAppPowerSync();
        const [db] = databases;
        // Another tab writes: the erasure waits for its turn.
        db.writeTransaction.mockImplementationOnce(async (work) => {
            window.localStorage.setItem(AUTH_MARKER_STORAGE_KEY, "user-b");
            window.localStorage.setItem(OWNER_KEY, "user-b");

            return work({ getAll: async () => [], execute: () => db.erase() });
        });

        recordSignOut();
        await teardownAppPowerSync({ clearLocalData: true });

        expect(db.erase).not.toHaveBeenCalled();
        expect(window.localStorage.getItem(OWNER_KEY)).toBe("user-b");
        expect(powerSyncDbRef.value).toBeNull();
    });

    it.each(["uploadData", "fetchCredentials"] as const)("ends a request without an answer (%s), which would hold the sign-out", async (exchange) => {
        await bootstrapAppPowerSync();
        const [db] = databases;
        db.getCrudTransactions.mockImplementation(async function* () {
            yield { crud: [{ op: "PATCH", toJSON: () => ({}) }], complete: vi.fn() };
        });
        const sent = vi.fn((_url: string, { signal }: RequestInit) =>
            new Promise<never>((_resolve, reject) => {
                signal?.addEventListener("abort", () => reject(signal.reason as Error));
            }),
        );
        vi.stubGlobal("fetch", sent);
        const exchanging = db.connect.mock.calls[0][0][exchange](db as never).then(
            () => "answered",
            () => "stopped",
        );
        await vi.waitFor(() => expect(sent).toHaveBeenCalledOnce());
        // Like the real one, without a shared worker.
        db.erase.mockImplementation(async () => {
            await exchanging;
        });

        recordSignOut();
        await teardownAppPowerSync({ clearLocalData: true });

        expect(await exchanging).toBe("stopped");
        expect(powerSyncDbRef.value).toBeNull();
        vi.unstubAllGlobals();
    });

    it("removes the copies of the changed rows before it clears the local data, which would copy each deleted row", async () => {
        const steps: string[] = [];
        setUp.next = (db) => {
            db.triggers.createDiffTrigger.mockResolvedValue(async () => void steps.push("copies removed"));
            db.erase.mockImplementation(async () => void steps.push("cleared"));
            db.close.mockImplementation(async () => void steps.push("closed"));
        };
        vi.mocked(wirePowerSyncCollections).mockImplementationOnce((db) => {
            void db.triggers.createDiffTrigger({} as never);
        });
        await bootstrapAppPowerSync();

        recordSignOut();
        await teardownAppPowerSync({ clearLocalData: true });

        expect(steps).toEqual(["copies removed", "cleared", "closed"]);
    });

    it("does not report a list that still reads the closed database, unlike one that fails while it is open", async () => {
        const fail = (): void =>
            databases[0].logger.log({
                level: LogLevels.error,
                message: "An error has been detected in the sync handler",
                error: new Error("Client has already been closed"),
            });
        await bootstrapAppPowerSync();
        vi.mocked(Sentry.captureException).mockClear();
        fail();
        expect(Sentry.captureException).toHaveBeenCalledOnce();

        await teardownAppPowerSync();
        fail();

        expect(Sentry.captureException).toHaveBeenCalledOnce();
    });

    it("signs the user out before it clears the local data", async () => {
        await bootstrapAppPowerSync();
        const auth = useAuthStore();
        let userDuringClear: unknown = "not cleared";
        databases[0].erase.mockImplementation(async () => {
            userDuringClear = auth.user;
        });

        await auth.logout();

        expect(userDuringClear).toBeNull();
    });

    it("starts again for the account that signed in meanwhile", async () => {
        let second: Promise<void> | undefined;
        setUp.next = (db) =>
            db.init.mockImplementationOnce(async () => {
                signIn("user-b");
                second = bootstrapAppPowerSync();
            });

        await bootstrapAppPowerSync();
        await second;

        expect(currentUserIdRef.value).toBe("user-b");
        expect(databases).toHaveLength(2);
        expect(databases[0].close).toHaveBeenCalledOnce();
        expect(databases[1].erase).toHaveBeenCalledOnce();
        expect(window.localStorage.getItem(OWNER_KEY)).toBe("user-b");
    });
});

describe("the connection to the server", () => {
    const never = () => new Promise<never>(() => undefined);

    afterEach(() => {
        activeProgramIdRef.value = "";
    });

    it("holds neither the local data nor a sign-out: another tab of a phone keeps it for as long as it is open", async () => {
        vi.useFakeTimers();
        setUp.next = (db) => db.connect.mockImplementation(never);

        void bootstrapAppPowerSync();
        await vi.advanceTimersByTimeAsync(0);
        expect(hasBootstrappedCollection.value).toBe(true);

        void teardownAppPowerSync();
        await vi.advanceTimersByTimeAsync(0);
        expect(databases[0].close).toHaveBeenCalledOnce();
    });

    it.each([
        { device: "a phone", enableMultiTabs: false, count: 1 },
        { device: "a computer, where a worker syncs for every tab", enableMultiTabs: true, count: 0 },
    ])("goes to the tab on screen on $device, until the data closes", async ({ enableMultiTabs, count }) => {
        const tabsOnScreen = async () => (await navigator.locks.query()).held!.filter(({ name }) => name!.includes("on-screen"));
        setUp.next = (db) => {
            db.database.getConfiguration = () => ({ enableMultiTabs });
        };

        await bootstrapAppPowerSync();
        await flushPromises();
        expect(await tabsOnScreen()).toHaveLength(count);

        await teardownAppPowerSync();
        await flushPromises();
        expect(await tabsOnScreen()).toEqual([]);
    });

    it("lets PowerSync hear of the open program as soon as it has its sync client, and no sooner: it would forget that it is connected", async () => {
        activeProgramIdRef.value = "paris";
        setUp.next = (db) => db.connect.mockImplementation(never);
        void bootstrapAppPowerSync();
        await flushPromises();
        const [db] = databases;
        expect(db.connect).toHaveBeenCalledOnce();
        expect(db.syncStream).not.toHaveBeenCalled();

        activeProgramIdRef.value = "montreal";
        db.createSyncClient();
        await flushPromises();

        expect(db.syncStream.mock.calls).toEqual([["program_scope", { program_id: "montreal" }]]);
    });

    it("asks a database that closed meanwhile for nothing", async () => {
        activeProgramIdRef.value = "paris";
        setUp.next = (db) => db.connect.mockImplementation(never);
        void bootstrapAppPowerSync();
        await flushPromises();
        const [closed] = databases;

        void teardownAppPowerSync();
        setUp.next = (db) => db.connect.mockImplementation(never);
        void bootstrapAppPowerSync();
        await flushPromises();
        closed.createSyncClient();
        await flushPromises();

        expect(databases).toHaveLength(2);
        expect(databases[1].syncStream).not.toHaveBeenCalled();
    });

    it("leaves the local data open when it fails, and the sync state tells it", async () => {
        setUp.next = (db) => db.connect.mockRejectedValue(new Error("no worker"));

        await bootstrapAppPowerSync();
        await flushPromises();

        expect(hasBootstrappedCollection.value).toBe(true);
        expect(persistenceUnavailable.value).toBe(false);
        expect(syncFacts.value.downloadError?.message).toBe("no worker");
    });

    describe("once PowerSync gave it up", () => {
        const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

        beforeEach(() => {
            vi.useFakeTimers();
            vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
        });

        it("is still told and reported once after a change of page, which reads a status without error", async () => {
            setUp.next = (db) => db.connect.mockRejectedValue(new Error("no worker"));
            void bootstrapAppPowerSync();
            await pass(1_000);

            for (let page = 0; page < 5; page++) {
                await bootstrapAppPowerSync();
                await pass(10_000);
            }

            expect(syncFacts.value.downloadError?.message).toBe("no worker");
            expect(syncState.value).toMatchObject({ kind: "online", reception: "failing" });
            expect(Sentry.captureException).toHaveBeenCalledOnce();
        });

        it("is tried again without anyone, as long as the server answers, and forgotten once it works", async () => {
            setUp.next = (db) => db.connect.mockRejectedValueOnce(new Error("no worker")).mockImplementation(async () => {
                db.createSyncClient();
                db.changeStatus({ ...db.currentStatus, connecting: true });
                await never();
            });
            void bootstrapAppPowerSync();

            await pass(20_000);

            expect(databases[0].connect).toHaveBeenCalledTimes(2);
            expect(syncFacts.value.downloadError).toBeNull();
            expect(Sentry.captureException).not.toHaveBeenCalled();
        });

        it("waits for the network before it tries again", async () => {
            vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
            setUp.next = (db) => db.connect.mockRejectedValue(new Error("no worker"));
            void bootstrapAppPowerSync();

            await pass(20_000);

            expect(databases[0].connect).toHaveBeenCalledOnce();
        });
    });

    it("tells nothing when it fails because the local data closed", async () => {
        let fail: (error: Error) => void = () => undefined;
        setUp.next = (db) => db.connect.mockImplementation(() => new Promise((_resolve, reject) => (fail = reject)));
        void bootstrapAppPowerSync();
        await flushPromises();

        await teardownAppPowerSync();
        fail(new Error("closed"));
        await flushPromises();

        expect(syncFacts.value.downloadError).toBeNull();
    });
});

describe("the local data that another tab erased", () => {
    /** That tab signed out, then `owner` signed in there. */
    function eraseFromAnotherTab(owner: string): void {
        window.localStorage.setItem(AUTH_MARKER_STORAGE_KEY, owner);
        window.localStorage.setItem(OWNER_KEY, owner);
        window.localStorage.setItem("billbateau.powersync.erasure", "now");
        window.dispatchEvent(new StorageEvent("storage", { key: "billbateau.powersync.erasure" }));
    }

    it("opens again for the same person: the lists of this tab follow nothing any more", async () => {
        await bootstrapAppPowerSync();

        eraseFromAnotherTab("user-a");
        await flushPromises();

        expect(databases).toHaveLength(2);
        expect(databases[0].close).toHaveBeenCalledOnce();
        expect(databases[1].erase).not.toHaveBeenCalled();
        expect(hasBootstrappedCollection.value).toBe(true);
    });

    it("does not open again when it is now that of someone else, whom the server cannot confirm: that would erase it", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
        await bootstrapAppPowerSync();

        eraseFromAnotherTab("user-b");
        await flushPromises();

        expect(databases).toHaveLength(1);
        expect(databases[0].close).not.toHaveBeenCalled();
    });
});

describe("a start without the server", () => {
    /** The answer to « who is signed in? ». */
    let session: () => Promise<Response>;

    const signedInAs = (id: string) => async () => Response.json({ user: { id } });

    beforeEach(() => {
        window.localStorage.setItem(OWNER_KEY, "user-a");
        useAuthStore().$patch({
            user: null,
            isAuthenticated: false,
            hasAuthenticatedBefore: true,
            offlineOwnerId: "user-a",
        });
        session = async () => {
            throw new TypeError("Failed to fetch");
        };
        vi.stubGlobal(
            "fetch",
            vi.fn((url: string) =>
                url.endsWith("/me")
                    ? session()
                    : Promise.resolve(Response.json({ endpoint: "https://sync.test", token: "token" })),
            ),
        );
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    const connectorOf = (db: FakeDatabase) => db.connect.mock.calls[0][0];

    it("opens the data of the remembered owner without waiting for the connection", async () => {
        setUp.next = (db) => db.connect.mockReturnValue(new Promise(() => undefined));

        await bootstrapAppPowerSync();

        expect(hasBootstrappedCollection.value).toBe(true);
        expect(persistenceUnavailable.value).toBe(false);
        expect(currentUserIdRef.value).toBe("user-a");
        expect(databases[0].erase).not.toHaveBeenCalled();
    });

    it("knows whether the open program is on the device before the page shows", async () => {
        activeProgramIdRef.value = "paris";
        setUp.next = (db) => db.getOptional.mockResolvedValue({ found: 1 });

        await bootstrapAppPowerSync();

        expect(programLoadState.value).toBe("loaded");

        await teardownAppPowerSync();
        expect(programLoadState.value).toBe("checking");
        activeProgramIdRef.value = "";
    });

    it("exchanges nothing with the server until it confirms the user", async () => {
        await bootstrapAppPowerSync();
        const [db] = databases;
        const connector = connectorOf(db);

        await expect(connector.fetchCredentials()).rejects.toThrow("Failed to fetch");
        await expect(connector.uploadData(db as never)).rejects.toThrow("Failed to fetch");
        expect(db.getCrudTransactions).not.toHaveBeenCalled();

        session = signedInAs("user-a");

        expect(await connector.fetchCredentials()).toMatchObject({ token: "token" });
        await connector.uploadData(db as never);
        expect(db.getCrudTransactions).toHaveBeenCalled();
        expect(databases).toHaveLength(1);
    });

    it("keeps the unsent writes, unsent, when the session is gone", async () => {
        await bootstrapAppPowerSync();
        const [db] = databases;
        session = async () => Response.json({}, { status: 401 });

        await expect(connectorOf(db).uploadData(db as never)).rejects.toThrow();

        expect(useAuthStore().requiresReauthentication).toBe(true);
        expect(db.getCrudTransactions).not.toHaveBeenCalled();
        expect(db.erase).not.toHaveBeenCalled();
        expect(window.localStorage.getItem(OWNER_KEY)).toBe("user-a");
    });

    it("sends nothing as another user, erases the data of the first one, and says what was lost", async () => {
        await bootstrapAppPowerSync();
        const [first] = databases;
        session = signedInAs("user-b");
        setUp.next = (db) => db.getUploadQueueStats.mockResolvedValue({ count: 2 });

        await expect(connectorOf(first).uploadData(first as never)).rejects.toThrow();
        await bootstrapAppPowerSync();

        expect(first.getCrudTransactions).not.toHaveBeenCalled();
        expect(databases).toHaveLength(2);
        expect(databases[1].erase).toHaveBeenCalledOnce();
        expect(currentUserIdRef.value).toBe("user-b");
        expect(Notify.create).toHaveBeenCalledWith(
            expect.objectContaining({ type: "warning", message: expect.stringContaining("were erased from this device") }),
        );
    });
});

describe("a tab that did not hear of another person", () => {
    it("sends nothing of the first person under the session of the second one", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => Response.json({ user: { id: "user-b" } })));
        await bootstrapAppPowerSync();
        const [db] = databases;
        const connector = db.connect.mock.calls[0][0];

        window.localStorage.setItem(AUTH_MARKER_STORAGE_KEY, "user-b");
        await expect(connector.uploadData(db as never)).rejects.toThrow();

        expect(db.getCrudTransactions).not.toHaveBeenCalled();
        expect(useAuthStore().localUserId()).toBe("user-b");
        vi.unstubAllGlobals();
    });

    it("follows the next person as soon as the server refuses the data of the first one", async () => {
        const fetch = vi.fn(async (url: string, _init?: RequestInit) =>
            url.endsWith("/me")
                ? Response.json({ user: { id: "user-b" } })
                : Response.json({ message: "This data belongs to someone else." }, { status: 409 }),
        );
        vi.stubGlobal("fetch", fetch);
        await bootstrapAppPowerSync();
        const connector = databases[0].connect.mock.calls[0][0];

        await expect(connector.fetchCredentials()).rejects.toThrow();

        const [, credentialsRequest] = fetch.mock.calls.find(([url]) => url.includes("credentials"))!;
        expect(credentialsRequest?.headers).toMatchObject({ "X-Local-Data-Owner": "user-a" });
        expect(useAuthStore().localUserId()).toBe("user-b");
        await vi.waitFor(() => expect(currentUserIdRef.value).toBe("user-b"));
        vi.unstubAllGlobals();
    });
});

describe("the list of programs", () => {
    const synced = { statusForPriority: () => ({ hasSynced: true }), forStream: () => undefined };

    beforeEach(() => {
        vi.mocked(wirePowerSyncCollections).mockImplementationOnce(() => {
            collectionRefs.programs.value = {
                status: "ready",
                utils: { getMeta: () => ({ trackedTableName: "__programs_tracking_1" }) },
            } as unknown as typeof collectionRefs.programs.value;
        });
    });

    it("is received only once its rows are in the collection: it would look empty", async () => {
        await bootstrapAppPowerSync();
        const [db] = databases;
        expect(initialUserScopeSyncComplete.value).toBe(false);

        vi.useFakeTimers();
        db.writeLock.mockResolvedValue({ found: 1 });
        db.changeStatus(synced);
        await vi.advanceTimersByTimeAsync(500);
        expect(initialUserScopeSyncComplete.value).toBe(false);

        db.writeLock.mockResolvedValue(null);
        await vi.advanceTimersByTimeAsync(100);
        expect(initialUserScopeSyncComplete.value).toBe(true);
    });

    it("shows at once when the device already holds it, even while the database is busy", async () => {
        setUp.next = (db) => {
            db.currentStatus = synced;
            db.writeLock.mockReturnValue(new Promise(() => undefined));
        };

        await bootstrapAppPowerSync();

        expect(initialUserScopeSyncComplete.value).toBe(true);
    });

    it("is not subscribed to again: PowerSync does it alone, and would count each program twice", async () => {
        activeProgramIdRef.value = "paris";

        await bootstrapAppPowerSync();

        expect(databases[0].syncStream.mock.calls).toEqual([["program_scope", { program_id: "paris" }]]);
        activeProgramIdRef.value = "";
    });

    it("is not received for an account that signed out while its rows were read", async () => {
        await bootstrapAppPowerSync();
        const [db] = databases;
        let answer: (row: null) => void = () => undefined;
        db.writeLock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        db.changeStatus(synced);

        await teardownAppPowerSync();
        answer(null);
        await flushPromises();

        expect(initialUserScopeSyncComplete.value).toBe(false);
    });
});

describe("the count of the unsent writes", () => {
    it("follows the queue without being asked, until the database closes", async () => {
        await bootstrapAppPowerSync();
        const [, queue] = [...databases[0].watchers].find(([sql]) => sql.includes("ps_crud"))!;

        queue.onResult({ array: [{ count: 3 }] });
        expect(outboxPendingCount.value).toBe(3);

        queue.onResult({ array: [{ count: 0 }] });
        expect(outboxPendingCount.value).toBe(0);

        queue.onResult({ array: [{ count: 2 }] });
        await teardownAppPowerSync();
        expect(outboxPendingCount.value).toBe(0);

        queue.onResult({ array: [{ count: 2 }] });
        expect(outboxPendingCount.value).toBe(0);
    });

    it("reads a closed database, and leaves it closed with its data", async () => {
        window.localStorage.setItem(OWNER_KEY, "user-a");
        setUp.next = (db) => db.getUploadQueueStats.mockResolvedValue({ count: 2 });

        expect(await countUnsentWrites()).toBe(2);

        expect(databases[0].connect).not.toHaveBeenCalled();
        expect(databases[0].close).toHaveBeenCalledOnce();
        expect(databases[0].erase).not.toHaveBeenCalled();
        expect(powerSyncDbRef.value).toBeNull();
    });

    it("leaves an open database open", async () => {
        await bootstrapAppPowerSync();
        databases[0].getUploadQueueStats.mockResolvedValue({ count: 1 });

        expect(await countUnsentWrites()).toBe(1);

        expect(databases).toHaveLength(1);
        expect(databases[0].close).not.toHaveBeenCalled();
    });

    it("does not wait for the connection of an open database", async () => {
        setUp.next = (db) => {
            db.connect.mockReturnValue(new Promise(() => undefined));
            db.getUploadQueueStats.mockResolvedValue({ count: 2 });
        };
        void bootstrapAppPowerSync();
        await flushPromises();

        expect(await countUnsentWrites()).toBe(2);
        expect(databases).toHaveLength(1);
    });

    it("opens nothing on a device without local data", async () => {
        expect(await countUnsentWrites()).toBe(0);
        expect(databases).toHaveLength(0);
    });
});

it("sends the writes that waited past the limit when the same person signs in again", async () => {
    await bootstrapAppPowerSync();
    await teardownAppPowerSync();

    await bootstrapAppPowerSync();
    const [closed, opened] = databases;
    await opened.connect.mock.calls[0][0].uploadData(opened as never);

    expect(closed.erase).not.toHaveBeenCalled();
    expect(opened.erase).not.toHaveBeenCalled();
    expect(opened.getCrudTransactions).toHaveBeenCalled();
});
