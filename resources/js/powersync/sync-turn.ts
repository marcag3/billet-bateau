/**
 * Without a shared worker, as on a phone, one tab syncs for all: PowerSync gives the turn to the first that asks, and it
 * keeps it even asleep. The browser stops the code of a tab behind another one, but leaves it its locks: the tab on
 * screen then received nothing. Here, the tab on screen takes the turn from a tab that is not.
 *
 * Each tab on screen holds a lock that says so. The browser keeps the list of the locks, with the tab of each one, so
 * nobody has to ask a tab that may sleep, nor to guess from its silence.
 */

/** For a tab that goes behind while another one stays on screen, or that asks for its turn a moment later. */
export const TURN_CHECK_MS = 2_000;

const ON_SCREEN_LOCK = "app-tab-on-screen-";

/** The part of the sync client of a tab that its public type leaves out. */
export type TabSync = {
    obtainLock: (request: { type: string; callback: () => Promise<unknown>; signal?: AbortSignal }) => Promise<unknown>;
    updateSyncStatus: (...status: never[]) => void;
    /** `control()` runs each step of the sync on the local database, such as a line that arrived. */
    options: { adapter: { control: (step: string, payload: never) => Promise<string> } };
};

/** What the browser gives to this tab. */
type Tab = { page: Document; locks: LockManager };

const thisTab = (): Tab => ({ page: document, locks: navigator.locks });

/** As PowerSync names it, from the name of the local database. */
function syncLockName(databaseName: string): string {
    return `streaming-sync-sync-${databaseName}`;
}

/**
 * Takes the turn to sync while this tab is on screen, from a tab that is not.
 *
 * @param databaseName
 * @param signal stops it, when the local data closes
 * @param tab
 */
export function takeSyncOnScreen(
    databaseName: string,
    signal: AbortSignal,
    { page, locks }: Tab = thisTab(),
): void {
    const syncLock = syncLockName(databaseName);
    const ownLock = `${ON_SCREEN_LOCK}${crypto.randomUUID()}`;
    let leaveScreen: (() => void) | null = null;

    async function takeTurn(): Promise<void> {
        for (;;) {
            const { held = [], pending = [] } = await locks.query();
            const ownId = held.find(({ name }) => name === ownLock)?.clientId;
            const syncingId = held.find(({ name }) => name === syncLock)?.clientId;
            const isSyncingOnScreen = held.some(
                ({ name, clientId }) => name?.startsWith(ON_SCREEN_LOCK) && clientId === syncingId,
            );
            const isWaiting = pending.some(({ name, clientId }) => name === syncLock && clientId === ownId);
            if (leaveScreen === null || ownId === undefined || syncingId === undefined || isSyncingOnScreen || !isWaiting) {
                return;
            }
            // Given back at once to the first tab that waits. If that one sleeps too, the next look takes it again.
            await locks.request(syncLock, { steal: true }, () => undefined);
        }
    }

    function check(): void {
        takeTurn().catch((error: unknown) => console.error("This tab could not ask for its turn to sync:", error));
    }

    function follow(): void {
        if (page.hidden || signal.aborted) {
            leaveScreen?.();
            leaveScreen = null;
        } else if (leaveScreen === null) {
            void locks.request(ownLock, {}, () => {
                // It went behind again before the browser gave the lock.
                if (page.hidden || signal.aborted) {
                    return;
                }
                check();

                return new Promise<void>((resolve) => {
                    leaveScreen = resolve;
                });
            });
        }
    }

    const timer = setInterval(() => {
        if (leaveScreen !== null) {
            check();
        }
    }, TURN_CHECK_MS);
    page.addEventListener("visibilitychange", follow, { signal });
    signal.addEventListener("abort", () => {
        clearInterval(timer);
        follow();
    });
    follow();
}

/** The name of this tab in the list of the locks. */
async function readOwnId(locks: LockManager): Promise<string | undefined> {
    const name = `app-tab-${crypto.randomUUID()}`;

    return locks.request(name, {}, async () => (await locks.query()).held?.find((lock) => lock.name === name)?.clientId);
}

/**
 * Lets another tab take the turn of this one. PowerSync would call it an error, wait, and tell every tab that the sync
 * stopped, over what the tab that now syncs says.
 *
 * A tab that wakes up may have lost its turn long ago, with lines of the server left to read. On top of what the other tab
 * received since, they would break the local copy, and PowerSync would download it all again. So once a tab went behind,
 * it looks whether the turn is still its own before each step.
 *
 * @param sync the sync client of this tab, before it connects
 * @param databaseName
 * @param signal once the local data closes
 * @param tab
 */
export function letGoOfSyncWhenTaken(
    sync: TabSync,
    databaseName: string,
    signal: AbortSignal,
    { page, locks }: Tab = thisTab(),
): void {
    const { adapter } = sync.options;
    const obtainLock = sync.obtainLock.bind(sync);
    const updateSyncStatus = sync.updateSyncStatus.bind(sync);
    const control = adapter.control.bind(adapter);
    const ownId = readOwnId(locks);
    /** The sync of the last turn, until it ends: the next one must not start before. */
    let work: Promise<unknown> | null = null;
    let isTaken = false;
    let wentBehind = page.hidden;

    async function isStillOwn(): Promise<boolean> {
        const { held = [] } = await locks.query();
        const syncing = held.find(({ name }) => name === syncLockName(databaseName));

        return syncing !== undefined && syncing.clientId === (await ownId);
    }

    page.addEventListener(
        "visibilitychange",
        () => {
            wentBehind ||= page.hidden;
        },
        { signal },
    );

    sync.updateSyncStatus = (...status) => {
        if (!isTaken) {
            updateSyncStatus(...status);
        }
    };

    adapter.control = async (step, payload) => {
        if (step !== "stop" && wentBehind) {
            const isShown = !page.hidden;
            isTaken ||= !(await isStillOwn());
            wentBehind = !isShown;
        }
        if (step !== "stop" && isTaken) {
            throw new Error("Another tab took the turn of this one to sync.");
        }

        return control(step, payload);
    };

    sync.obtainLock = async (request) => {
        if (request.type !== "sync") {
            return obtainLock(request);
        }

        await work?.catch(() => undefined);
        isTaken = false;
        const callback = (): Promise<unknown> => {
            const turn = request.callback().finally(() => {
                work = null;
            });
            work = turn;

            return turn;
        };

        try {
            return await obtainLock({ ...request, callback });
        } catch (error) {
            // The lock ends before the work it was given for: only another tab that takes it does that.
            isTaken ||= work !== null;
            if (!isTaken) {
                throw error;
            }

            // PowerSync then stops this sync, and asks for its next turn.
            return { immediateRestart: true };
        }
    };
}
