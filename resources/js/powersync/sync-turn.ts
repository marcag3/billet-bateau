import type { WebStreamingSyncImplementation } from "@powersync/web";

/**
 * Without a shared worker, as on a phone, one tab syncs for all, and one sends the queue: PowerSync gives each turn to the
 * first tab that asks, which keeps it even asleep. The browser stops the code of a tab behind another one, but leaves it
 * its locks: the tab on screen then received nothing, and its changes waited behind those that the other one was sending.
 * Here, the tab on screen takes both turns from a tab that is not.
 *
 * Each tab on screen holds a lock that says so. The browser keeps the list of the locks, with the tab of each one, so
 * nobody has to ask a tab that may sleep, nor to guess from its silence.
 *
 * A tab that wakes up may still have the answer to what it was sending, which the other one sent again meanwhile. Nothing
 * here keeps it from handling it: `settleAnswers()` only handles the answer to a change that is still in the queue.
 */

type LockRequest<T> = Parameters<typeof WebStreamingSyncImplementation.prototype.obtainLock<T>>[0];

/** For a tab that goes behind while another one stays on screen, or that asks for its turn a moment later. */
export const TURN_CHECK_MS = 2_000;

const ON_SCREEN_LOCK = "app-tab-on-screen-";

/** What the browser gives to this tab. Without the list of the locks, nothing here changes what PowerSync does. */
type Tab = { page: Document; locks: LockManager | undefined };

const thisTab = (): Tab => ({ page: document, locks: navigator.locks });

function canListLocks(locks: LockManager | undefined): locks is LockManager {
    return typeof locks?.query === "function";
}

/** As PowerSync names it: `sync` to receive, `crud` to send the queue. */
function lockName(type: "sync" | "crud", databaseName: string): string {
    return `streaming-sync-${type}-${databaseName}`;
}

/**
 * Takes the turns to receive and to send while this tab is on screen, from a tab that is not.
 *
 * @param databaseName
 * @param askToSend makes the sync client of this tab ask for its turn to send
 * @param signal stops it, when the local data closes
 * @param tab
 */
export function takeSyncOnScreen(
    databaseName: string,
    askToSend: () => void,
    signal: AbortSignal,
    { page, locks }: Tab = thisTab(),
): void {
    if (!canListLocks(locks)) {
        return;
    }
    const syncLock = lockName("sync", databaseName);
    const crudLock = lockName("crud", databaseName);
    const ownLock = `${ON_SCREEN_LOCK}${crypto.randomUUID()}`;
    let leaveScreen: (() => void) | null = null;

    const takeTurns = async (): Promise<void> => {
        for (;;) {
            const { held = [], pending = [] } = await locks.query();
            const ownId = held.find(({ name }) => name === ownLock)?.clientId;
            const isOwn = ({ name, clientId }: LockInfo) => name === syncLock && clientId === ownId;
            const isBehind = (turn: string) => {
                const holder = held.find(({ name }) => name === turn)?.clientId;

                return (
                    holder !== undefined &&
                    !held.some(({ name, clientId }) => name?.startsWith(ON_SCREEN_LOCK) && clientId === holder)
                );
            };
            // A tab without a sync client, as during its sign-in, has nothing to do with a turn.
            const isWaiting = pending.some(isOwn);
            if (leaveScreen === null || ownId === undefined || !(isWaiting || held.some(isOwn))) {
                return;
            }

            // Given back at once to the first tab that waits. If that one sleeps too, the next look takes it again.
            if (isWaiting && isBehind(syncLock)) {
                await locks.request(syncLock, { steal: true }, () => undefined);
            } else if (isBehind(crudLock)) {
                await locks.request(crudLock, { steal: true }, () => undefined);
                askToSend();
            } else {
                return;
            }
        }
    };

    function check(): void {
        takeTurns().catch((error: unknown) => console.error("This tab could not ask for its turn to sync:", error));
    }

    const follow = (): void => {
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
    };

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

/** A lock that another tab may take from this one, which hears of it late when it sleeps. */
function createTurn(name: string, locks: LockManager, ownId: Promise<string | undefined>) {
    /** What the last turn was for, until it ends: the next one must not start before. */
    let work: Promise<unknown> | null = null;
    let isTaken = false;
    /** False when the lock has another name than the one we know, as an update of PowerSync may give it. */
    let isListed = false;

    const isStillOwn = async (): Promise<boolean> => {
        const { held = [] } = await locks.query();
        const holder = held.find((lock) => lock.name === name);

        return holder !== undefined && holder.clientId === (await ownId);
    };

    return {
        /** As far as this tab heard. */
        isTaken: () => isTaken,
        /** Asks the browser too. */
        hasLost: async (): Promise<boolean> => {
            isTaken ||= isListed && !(await isStillOwn());

            return isTaken;
        },
        /**
         * @param request
         * @param obtainLock of PowerSync
         * @param whenTaken what to answer PowerSync once another tab took the turn, instead of an error
         */
        async wait<T>(
            request: LockRequest<T>,
            obtainLock: (request: LockRequest<T>) => Promise<T>,
            whenTaken: () => T,
        ): Promise<T> {
            await work?.catch(() => undefined);
            isTaken = false;
            const runTurn = async (): Promise<T> => {
                isListed = await isStillOwn();

                return request.callback();
            };
            const callback = (): Promise<T> => {
                const turn = runTurn().finally(() => {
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

                return whenTaken();
            }
        },
    };
}

/**
 * Lets another tab take the turns of this one. PowerSync would call it an error, wait, tell every tab that the sync
 * stopped, over what the tab that now syncs says, and never send again from this one.
 *
 * A tab that wakes up may have lost its turn long ago, with lines of the server left to read. On top of what the other tab
 * received since, they would break the local copy, and PowerSync would download it all again. So once a tab went behind,
 * it looks whether the turn is still its own before each step. It does the same before each batch that it sends.
 *
 * @param sync the sync client of this tab, before it connects
 * @param databaseName
 * @param signal once the local data closes
 * @param tab
 * @returns whether this tab lost its turn to send
 */
export function letGoOfSyncWhenTaken(
    sync: WebStreamingSyncImplementation,
    databaseName: string,
    signal: AbortSignal,
    { page, locks }: Tab = thisTab(),
): () => Promise<boolean> {
    if (!canListLocks(locks)) {
        return async () => false;
    }
    // `control()` runs each step of the sync on the local database, such as a line that arrived.
    const { adapter } = sync.webOptions;
    const control = adapter.control.bind(adapter);
    const nextCrudItem = adapter.nextCrudItem.bind(adapter);
    const updateLocalTarget = adapter.updateLocalTarget.bind(adapter);
    const obtainLock = sync.obtainLock.bind(sync);
    // Its public type leaves this one out. TypeScript still knows it by this name.
    const updateSyncStatus = sync["updateSyncStatus"].bind(sync);
    const ownId = readOwnId(locks);
    const receiving = createTurn(lockName("sync", databaseName), locks, ownId);
    const sending = createTurn(lockName("crud", databaseName), locks, ownId);
    let wentBehind = page.hidden;

    page.addEventListener(
        "visibilitychange",
        () => {
            wentBehind ||= page.hidden;
        },
        { signal },
    );

    sync["updateSyncStatus"] = (...status) => {
        if (!receiving.isTaken()) {
            updateSyncStatus(...status);
        }
    };

    adapter.control = async (step, payload) => {
        const isEnd = `${step}` === "stop";
        if (!isEnd && wentBehind) {
            const isShown = !page.hidden;
            await receiving.hasLost();
            wentBehind = !isShown;
        }
        if (!isEnd && receiving.isTaken()) {
            throw new Error("Another tab took the turn of this one to sync.");
        }

        return control(step, payload);
    };

    // PowerSync goes on with its turn to send until the queue is empty: it is, for a tab that lost it.
    adapter.nextCrudItem = async () => ((await sending.hasLost()) ? undefined : nextCrudItem());
    adapter.updateLocalTarget = async (request) => !(await sending.hasLost()) && updateLocalTarget(request);

    sync.obtainLock = <T>(request: LockRequest<T>): Promise<T> =>
        `${request.type}` === "sync"
            ? // PowerSync then stops this sync, and asks for its next turn.
              receiving.wait(request, obtainLock, () => ({ immediateRestart: true }) as T)
            : sending.wait(request, obtainLock, () => {
                  // For what is left in the queue once the other tab has gone.
                  sync.triggerCrudUpload();

                  return undefined as T;
              });

    return sending.hasLost;
}
