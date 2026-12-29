import { DBAdapter, type LockContext } from '@powersync/common';
import type { PowerSyncDatabase } from '@powersync/web';
import * as Sentry from '@sentry/vue';
import { Notify } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isDatabaseSilent, SILENCE_LIMIT_S, watchDatabaseSilence } from '../../powersync/database-silence';
import { failedLists } from '../../powersync/failed-lists';
import { collectionRefs } from '../../powersync/powersync-runtime-state';

vi.mock('@sentry/vue', () => ({ captureException: vi.fn() }));

const dismiss = vi.fn();
vi.mock('quasar', async (importOriginal) => ({ ...(await importOriginal<object>()), Notify: { create: vi.fn(() => dismiss) } }));

let closing: AbortController;
type Work = (tx: LockContext) => Promise<unknown>;

/** The works that wait for the database, oldest first: each call answers one. */
let answers: (() => void)[];
/** The same works: each call makes one give up before it got the lock, like the time limit of PowerSync. */
let limits: (() => void)[];

/** A lock that another tab keeps, until `answers` or `limits` says otherwise. */
const heldLock = (work: Work) =>
    new Promise((resolve, reject) => {
        answers.push(() => resolve(work({} as LockContext)));
        limits.push(() => reject(new DOMException('signal timed out', 'TimeoutError')));
    });
let database: PowerSyncDatabase['database'];

/** Something that the app asks the database, whatever it is. */
const ask = (lock: 'readLock' | 'writeLock' = 'readLock'): Promise<unknown> => database[lock](async () => undefined);
const pass = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);
async function answer(): Promise<void> {
    limits.shift();
    answers.shift()?.();
    await pass(0);
}
async function giveUp(): Promise<void> {
    answers.shift();
    limits.shift()?.();
    await pass(0);
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answers = [];
    limits = [];
    database = { readLock: heldLock, writeLock: heldLock } as unknown as typeof database;
    closing = new AbortController();
    watchDatabaseSilence({ database } as PowerSyncDatabase, closing.signal);
});

afterEach(() => {
    closing.abort();
    collectionRefs.trips.value = null;
    collectionRefs.boats.value = null;
    failedLists.value = new Set();
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe.each(['readLock', 'writeLock'] as const)('a database that never answers a %s', (lock) => {
    it('is told after a while, until it answers', async () => {
        void ask(lock);
        await pass(SILENCE_LIMIT_S - 1);
        expect(isDatabaseSilent.value).toBe(false);
        expect(Notify.create).not.toHaveBeenCalled();

        await pass(1);
        expect(isDatabaseSilent.value).toBe(true);
        expect(Notify.create).toHaveBeenCalledOnce();
        expect(vi.mocked(Notify.create).mock.calls[0][0]).toMatchObject({
            caption: expect.stringMatching(/check your last change .* Do not clear the browser data/) as string,
        });
        expect(dismiss).not.toHaveBeenCalled();

        await answer();
        expect(isDatabaseSilent.value).toBe(false);
        expect(dismiss).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });
});

describe('a work that gives up before it gets the lock', () => {
    it('is no answer: the message stays, and leaves once the database answers', async () => {
        const save = ask('writeLock');
        await pass(SILENCE_LIMIT_S);
        await Promise.all([expect(save).rejects.toThrow('timed out'), giveUp()]);
        await pass(60);
        expect(isDatabaseSilent.value).toBe(true);
        expect(dismiss).not.toHaveBeenCalled();
        expect(Notify.create).toHaveBeenCalledOnce();

        // Nobody asks anything more: the watch does, once at a time.
        expect(answers).toHaveLength(1);
        await answer();
        expect(isDatabaseSilent.value).toBe(false);
        expect(dismiss).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('does not hide the silence when it gives up in the background', async () => {
        const isHidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        const save = ask('writeLock');
        await pass(120);
        await Promise.all([expect(save).rejects.toThrow('timed out'), giveUp()]);
        isHidden.mockReturnValue(false);

        await pass(SILENCE_LIMIT_S);
        expect(isDatabaseSilent.value).toBe(true);
    });

    it('stops with the database', async () => {
        void ask().catch(() => undefined);
        await giveUp();
        closing.abort();
        await pass(60);

        expect(answers).toHaveLength(0);
        expect(vi.getTimerCount()).toBe(0);
    });
});

it('counts the start of a work as an answer: the lock is free', async () => {
    let finish: () => void = () => undefined;
    void database.writeLock(() => new Promise<void>((resolve) => (finish = resolve)));
    await pass(SILENCE_LIMIT_S);
    await answer();
    expect(isDatabaseSilent.value).toBe(false);

    await pass(SILENCE_LIMIT_S);
    expect(isDatabaseSilent.value).toBe(true);
    finish();
    await pass(0);
    expect(isDatabaseSilent.value).toBe(false);
});

it.each([
    ['getAll', (db: DBAdapter) => db.getAll('SELECT 1')],
    ['execute', (db: DBAdapter) => db.execute('DELETE FROM trips')],
    ['writeTransaction', (db: DBAdapter) => db.writeTransaction(async () => undefined)],
])('hears what PowerSync asks with %s()', async (_name, run) => {
    class HeldAdapter extends DBAdapter {
        readonly name = 'held';
        close = () => undefined;
        refreshSchema = async () => undefined;
        readLock<T>(work: (tx: LockContext) => Promise<T>) {
            return heldLock(work) as Promise<T>;
        }
        writeLock<T>(work: (tx: LockContext) => Promise<T>) {
            return heldLock(work) as Promise<T>;
        }
    }
    const adapter = new HeldAdapter();
    watchDatabaseSilence({ database: adapter } as unknown as PowerSyncDatabase, closing.signal);

    void run(adapter);
    await pass(SILENCE_LIMIT_S);
    expect(isDatabaseSilent.value).toBe(true);
});

describe('a database that is only slow', () => {
    it('is not told while it answers something, however long the rest waits', async () => {
        for (let count = 0; count < 5; count++) {
            void ask();
        }

        for (let count = 0; count < 5; count++) {
            await pass(SILENCE_LIMIT_S - 1);
            await answer();
        }

        expect(Notify.create).not.toHaveBeenCalled();
    });

    it('counts an error as an answer', async () => {
        const save = database.writeLock(async () => Promise.reject(new Error('disk full')));
        await Promise.all([expect(save).rejects.toThrow('disk full'), answer()]);

        expect(vi.getTimerCount()).toBe(0);
    });

    it('starts from zero after a time when nothing was asked', async () => {
        void ask();
        await pass(SILENCE_LIMIT_S - 1);
        await answer();
        await pass(60);

        void ask();
        await pass(SILENCE_LIMIT_S - 1);

        expect(isDatabaseSilent.value).toBe(false);
    });

    it('is not told when the device wakes up, whatever the clock says', async () => {
        void ask();
        await pass(1);
        vi.setSystemTime(Date.now() + 3_600_000);
        await pass(1);

        expect(isDatabaseSilent.value).toBe(false);
    });

    it('is not told for the time spent in the background', async () => {
        const isHidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        void ask();
        await pass(SILENCE_LIMIT_S * 10);
        isHidden.mockReturnValue(false);
        await pass(SILENCE_LIMIT_S - 1);
        expect(isDatabaseSilent.value).toBe(false);

        await pass(1);
        expect(isDatabaseSilent.value).toBe(true);
    });
});

describe('the lists', () => {
    const list = (status: string) => ({ status }) as never;

    it('count as failed when they still load, and the message comes too: a change may wait with them', async () => {
        collectionRefs.trips.value = list('loading');
        collectionRefs.boats.value = list('ready');
        void ask();
        await pass(SILENCE_LIMIT_S);

        expect([...failedLists.value]).toEqual(['trips']);
        expect(Notify.create).toHaveBeenCalledOnce();
    });

    it('count as failed when they start to load during the silence', async () => {
        void ask();
        await pass(SILENCE_LIMIT_S);
        expect(failedLists.value.size).toBe(0);

        collectionRefs.trips.value = list('loading');
        await pass(1);
        expect([...failedLists.value]).toEqual(['trips']);
    });
});

it('leaves nothing behind when the database closes, as on a sign-out', async () => {
    void ask();
    await pass(SILENCE_LIMIT_S);
    closing.abort();
    expect(isDatabaseSilent.value).toBe(false);
    expect(dismiss).toHaveBeenCalledOnce();

    void ask();
    await answer();
    expect(vi.getTimerCount()).toBe(0);
    expect(dismiss).toHaveBeenCalledOnce();
});

it('is reported once, whatever waits and however often it comes back', async () => {
    vi.resetModules();
    const fresh = await import('../../powersync/database-silence');
    const other = { readLock: heldLock, writeLock: heldLock } as unknown as typeof database;
    fresh.watchDatabaseSilence({ database: other } as PowerSyncDatabase, closing.signal);

    for (let count = 0; count < 2; count++) {
        void other.readLock(async () => undefined);
        void other.writeLock(async () => undefined);
        await pass(SILENCE_LIMIT_S * 2);
        await answer();
        await answer();
    }

    expect(Sentry.captureException).toHaveBeenCalledOnce();
    expect(vi.mocked(Sentry.captureException).mock.calls[0][0]).toMatchObject({ message: 'The local database no longer answers' });
});
