import { SyncStreamConnectionMethod, WebStreamingSyncImplementation } from '@powersync/web';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { letGoOfSyncWhenTaken, takeSyncOnScreen, TURN_CHECK_MS } from '../../powersync/sync-turn';
import { createLockManager } from '../mocks/lock-manager';

const SYNC_LOCK = 'streaming-sync-sync-app.db';

let locks: ReturnType<typeof createLockManager>;
let closing: AbortController;

const pageOf = ({ isHidden }: { isHidden: boolean }) =>
    Object.assign(new EventTarget(), { hidden: isHidden }) as unknown as Document & { hidden: boolean };

/** The tests run in one page, so each tab has its own document and its own locks. */
function openTab(id: string, { isHidden = false, lockName = 'streaming-sync', canListLocks = true } = {}) {
    const page = pageOf({ isHidden });
    const tabLocks = locks.tab(id);
    const givenLocks = canListLocks ? tabLocks : ({ request: tabLocks.request } as LockManager);
    const statuses: unknown[] = [];
    const steps: string[] = [];
    let endIteration: () => void = () => undefined;
    let iterations = 0;
    let isAwake: Promise<void> = Promise.resolve();

    /** What PowerSync does in a tab, until it is told to stop. */
    const sync = {
        webOptions: { adapter: { control: async (step: string, _payload: never) => String(steps.push(step)) } },
        updateSyncStatus: (status: unknown) => void statuses.push(status),
        obtainLock: ({ type, callback, signal }: { type: string; callback: () => Promise<unknown>; signal?: AbortSignal }) =>
            tabLocks.request(`${lockName}-${type}-app.db`, { signal }, callback).finally(() => isAwake) as Promise<unknown>,
    };
    letGoOfSyncWhenTaken(sync as unknown as WebStreamingSyncImplementation, 'app.db', closing.signal, { page, locks: givenLocks });
    takeSyncOnScreen('app.db', closing.signal, { page, locks: givenLocks });

    return {
        statuses,
        steps,
        step: (name: string) => sync.webOptions.adapter.control(name, null as never),
        sync,
        iterationCount: () => iterations,
        /** Asks for its turn to sync, and holds it until `stop()`. */
        connect: () =>
            sync.obtainLock({
                type: 'sync',
                callback: () => {
                    iterations += 1;
                    return new Promise<void>((resolve) => {
                        endIteration = resolve;
                    });
                },
            }),
        stop: () => endIteration(),
        /** Until it wakes up, it hears of nothing, such as the loss of its lock. */
        sleep: () => {
            isAwake = new Promise(() => undefined);
        },
        show: (isShown: boolean) => {
            page.hidden = !isShown;
            page.dispatchEvent(new Event('visibilitychange'));
        },
    };
}

async function syncingTab(): Promise<string | undefined> {
    await settle();
    const { held } = await locks.tab('anyone').query();

    return held!.find(({ name }) => name === SYNC_LOCK)?.clientId;
}

const settle = () => vi.advanceTimersByTimeAsync(10);

beforeEach(() => {
    vi.useFakeTimers();
    locks = createLockManager();
    closing = new AbortController();
});

afterEach(() => {
    closing.abort();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe('the tab that syncs, when only one can', () => {
    it('is the one on screen, whether it opens or comes back, even if the other never answers', async () => {
        const first = openTab('first');
        void first.connect();
        expect(await syncingTab()).toBe('first');

        first.show(false);
        const second = openTab('second');
        void second.connect();
        await vi.advanceTimersByTimeAsync(TURN_CHECK_MS);
        expect(await syncingTab()).toBe('second');

        // Awake again: it ends its last sync, and asks for its next turn.
        first.stop();
        void first.connect();
        second.show(false);
        first.show(true);
        await vi.advanceTimersByTimeAsync(TURN_CHECK_MS);
        expect(await syncingTab()).toBe('first');
    });

    it('stays the same while it is on screen too, or while no tab is', async () => {
        const first = openTab('first');
        void first.connect();
        const second = openTab('second');
        void second.connect();
        await vi.advanceTimersByTimeAsync(3 * TURN_CHECK_MS);
        expect(await syncingTab()).toBe('first');

        second.show(false);
        first.show(false);
        await vi.advanceTimersByTimeAsync(3 * TURN_CHECK_MS);
        expect(await syncingTab()).toBe('first');
        expect(second.iterationCount()).toBe(0);
    });

    it('changes when it goes behind while another one stays on screen', async () => {
        const first = openTab('first');
        void first.connect();
        const second = openTab('second');
        void second.connect();
        await settle();

        first.show(false);
        await vi.advanceTimersByTimeAsync(TURN_CHECK_MS);
        expect(await syncingTab()).toBe('second');
    });

    it('is not another sleeping tab that waited longer', async () => {
        for (const id of ['first', 'asleep', 'asleep too']) {
            void openTab(id, { isHidden: true }).connect();
        }
        const shown = openTab('shown');
        void shown.connect();
        await vi.advanceTimersByTimeAsync(TURN_CHECK_MS);

        expect(await syncingTab()).toBe('shown');
    });

    it('is left alone by a tab that does not sync, as during its sign-in', async () => {
        void openTab('first', { isHidden: true }).connect();
        openTab('second');
        await vi.advanceTimersByTimeAsync(TURN_CHECK_MS);

        expect(await syncingTab()).toBe('first');
    });

    it('is no longer asked for once the local data closes', async () => {
        const first = openTab('first');
        void first.connect();
        closing.abort();
        const second = openTab('second');
        void second.connect();
        await vi.advanceTimersByTimeAsync(TURN_CHECK_MS);

        expect(await syncingTab()).toBe('first');
    });
});

describe('a tab that lost its turn', () => {
    it('asks for another one without an error, and keeps the end of its own sync for itself', async () => {
        const first = openTab('first');
        const turn = first.connect();
        await settle();
        first.sync.updateSyncStatus('connected');

        first.show(false);
        void openTab('second').connect();
        await vi.advanceTimersByTimeAsync(TURN_CHECK_MS);
        // PowerSync starts again at once, without the wait that follows an error.
        await expect(turn).resolves.toEqual({ immediateRestart: true });

        first.sync.updateSyncStatus('disconnected');
        expect(first.statuses).toEqual(['connected']);

        const next = first.connect();
        await settle();
        first.stop();
        await settle();
        first.sync.updateSyncStatus('connected, says the second');
        expect(first.statuses).toEqual(['connected', 'connected, says the second']);
        void next;
    });

    it('writes nothing more when it wakes up, even before it hears that it lost its turn', async () => {
        const first = openTab('first');
        void first.connect();
        await settle();
        first.show(false);
        first.sleep();
        void openTab('second').connect();
        await vi.advanceTimersByTimeAsync(TURN_CHECK_MS);
        first.show(true);

        await expect(first.step('line_text')).rejects.toThrow('Another tab');
        await first.step('stop');
        expect(first.steps).toEqual(['stop']);
    });

    it('goes on by itself after it went behind and nobody took its turn', async () => {
        const first = openTab('first');
        void first.connect();
        await settle();
        first.show(false);
        await first.step('line_text');
        first.show(true);
        await first.step('line_text');

        expect(first.steps).toEqual(['line_text', 'line_text']);
    });

    it('does not start its next sync before the last one has ended', async () => {
        const first = openTab('first');
        void first.connect();
        await settle();
        first.show(false);
        const second = openTab('second');
        void second.connect();
        await vi.advanceTimersByTimeAsync(TURN_CHECK_MS);
        void first.connect();
        second.stop();
        await settle();
        expect(first.iterationCount()).toBe(1);

        first.stop();
        await settle();
        expect(first.iterationCount()).toBe(2);
    });

    it('still tells a sync that failed by itself', async () => {
        const { sync } = openTab('first');
        const failure = new Error('disk I/O error');

        await expect(sync.obtainLock({ type: 'sync', callback: () => Promise.reject(failure) })).rejects.toBe(failure);
    });
});

describe('a tab that went behind and comes back', () => {
    it.each([
        ['the lock has another name since an update of PowerSync', { lockName: 'renamed' }],
        ['the browser cannot list the locks', { canListLocks: false }],
    ])('syncs on like before when %s', async (_case, setting) => {
        const first = openTab('first', setting);
        void first.connect();
        await settle();
        first.show(false);
        await first.step('line_text');
        first.show(true);
        await first.step('line_text');
        first.sync.updateSyncStatus('connected');

        expect(first.steps).toEqual(['line_text', 'line_text']);
        expect(first.statuses).toEqual(['connected']);
        expect(first.iterationCount()).toBe(1);
    });
});

// An update of PowerSync may change what this relies on without a word: the name of its lock, and what it does of
// `immediateRestart`.
it('goes to the tab on screen from the sync client of PowerSync itself, which asks for its next turn at once', async () => {
    vi.stubGlobal('navigator', { locks: locks.tab('first') });
    let endLine: (error: Error) => void = () => undefined;
    const adapter = {
        hasMigratedSubkeys: async () => true,
        updateLocalTarget: async () => false,
        control: (step: string) =>
            step === 'stop' ? Promise.resolve('[]') : new Promise((_resolve, reject) => (endLine = reject)),
    };
    const sync = new WebStreamingSyncImplementation({
        adapter,
        connector: { fetchCredentials: async () => null },
        identifier: 'app.db',
        logger: { log: () => undefined },
        subscriptions: [],
    } as never);
    letGoOfSyncWhenTaken(sync, 'app.db', closing.signal, { page: pageOf({ isHidden: true }), locks: locks.tab('first') });
    void sync.connect({
        appMetadata: {},
        checkpointMode: 'legacy',
        connectionMethod: SyncStreamConnectionMethod.HTTP,
        retryDelayMs: 3_600_000,
    } as never);
    expect(await syncingTab()).toBe('first');

    void openTab('second').connect();
    await vi.advanceTimersByTimeAsync(TURN_CHECK_MS);
    expect(await syncingTab()).toBe('second');

    endLine(new Error('asleep until now'));
    await settle();
    const { pending } = await locks.tab('anyone').query();
    expect(pending).toMatchObject([{ name: SYNC_LOCK, clientId: 'first' }]);
    expect(sync.syncStatus.jsState).toEqual({});
});
