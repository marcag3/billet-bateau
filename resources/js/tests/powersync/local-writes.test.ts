import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef, watch } from 'vue';
import { appPowerSyncSchema } from '../../powersync/app.powersync-schema';
import { readyCollection, writeLocally, writeTogether, type WriteRow } from '../../powersync/local-writes';
import { isWritingLocally } from '../../powersync/writes-in-progress';
import { AUTH_MARKER_STORAGE_KEY } from '../../store/auth-marker';
import { setLocale } from '../../utilities/i18n';
import { InMemoryTransactor, saveAction } from '../mocks/in-memory-transactor';
import { localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';
import { createTestDatabase } from '../mocks/powersync-database';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

const guide = { id: 'guide-1', program_id: 'program-1', name: 'Marie', staff_user_id: null };

beforeEach(() => {
    saveAction.mockReset().mockResolvedValue();
});

describe('writeLocally()', () => {
    beforeEach(() => {
        mocks.context = { powerSyncDbRef: shallowRef({}), collections: { guides: shallowRef(localCollection([guide])) } };
    });

    it('waits until the device has saved the write', async () => {
        let finish!: () => void;
        saveAction.mockReturnValue(new Promise((resolve) => (finish = resolve)));
        const onSaved = vi.fn();

        const write = writeLocally('guides', (guides) =>
            guides.update('guide-1', (draft) => {
                draft.name = 'Luc';
            }),
        ).then(onSaved);
        await vi.waitFor(() => expect(readyCollection('guides').get('guide-1')?.name).toBe('Luc'));
        expect(onSaved).not.toHaveBeenCalled();

        finish();
        await write;
        expect(onSaved).toHaveBeenCalledOnce();
    });

    it('gives the refusal of the device to the caller, and puts the row back', async () => {
        saveAction.mockRejectedValue(new Error('disk full'));

        await expect(
            writeLocally('guides', (guides) =>
                guides.update('guide-1', (draft) => {
                    draft.name = 'Luc';
                }),
            ),
        ).rejects.toThrow('disk full');

        expect(readyCollection('guides').get('guide-1')?.name).toBe('Marie');
    });

    it.each([
        ['saved', undefined, []],
        ['refused', new Error('disk full'), ['guide-1']],
    ])('keeps a deleted row on screen until the device has %s its deletion', async (_answer, error, left) => {
        let answer!: () => void;
        saveAction.mockReturnValue(new Promise((resolve, reject) => (answer = () => (error ? reject(error) : resolve()))));
        const guides = readyCollection('guides');
        const onChange = vi.fn();
        guides.subscribeChanges(onChange, { includeInitialState: true });
        onChange.mockClear();

        const deletion = writeLocally('guides', (rows) => rows.delete('guide-1')).catch((reason: unknown) => reason);
        await vi.waitFor(() => expect(saveAction).toHaveBeenCalled());
        expect(guides.has('guide-1')).toBe(true);

        answer();
        expect(await deletion).toEqual(error ?? { value: undefined, actionIds: [] });
        expect(guides.toArray.map(({ id }) => id)).toEqual(left);
        // A page would close the form of a row that leaves, even if it comes back at once.
        expect(onChange).toHaveBeenCalledTimes(error ? 0 : 1);
    });

    it('rejects, rather than throws, when the change itself is refused', async () => {
        const write = writeLocally('guides', (guides) => guides.delete('unknown'));

        await expect(write).rejects.toThrow();
        await vi.waitFor(() => expect(isWritingLocally.value).toBe(false));
    });

    it.each([
        ['their session expired', null, true],
        ['they are still signed in', 'user-a', true],
        ['they signed out in another tab', 'signed-out', false],
        ['someone else signed in in another tab', 'user-b', false],
    ])('saves a change of the owner of the local data only: %s', async (_case, marker, isSaved) => {
        mocks.context.currentUserIdRef = ref('user-a');
        if (marker !== null) {
            window.localStorage.setItem(AUTH_MARKER_STORAGE_KEY, marker);
        }

        const write = writeLocally('guides', (guides) => guides.delete('guide-1'));

        await (isSaved ? expect(write).resolves.toBeDefined() : expect(write).rejects.toThrow('is not ready'));
        expect(saveAction).toHaveBeenCalledTimes(isSaved ? 1 : 0);
        window.localStorage.removeItem(AUTH_MARKER_STORAGE_KEY);
    });

    it.each([
        ['fr', 'Les données de cet appareil ne sont pas prêtes. Réessayez dans un instant.'],
        ['en', 'The data on this device is not ready. Try again in a moment.'],
    ])('says in %s that the data is not ready', async (locale, message) => {
        setLocale(locale);
        mocks.context = { powerSyncDbRef: shallowRef({}), collections: { guides: shallowRef(null) } };
        const write = vi.fn();

        await expect(writeLocally('guides', write)).rejects.toThrow(message);

        expect(write).not.toHaveBeenCalled();
    });
});

describe('writeTogether()', () => {
    function onDevice() {
        const voyages = localCollection<Record<string, unknown>>([{ id: 'other', status: 'ready' }]);
        const boats = localCollection<Record<string, unknown>>([{ id: 'old-boat', voyage_id: 'other' }]);
        mocks.context = {
            powerSyncDbRef: shallowRef({}),
            collections: { voyages: shallowRef(voyages), voyage_boat: shallowRef(boats) },
        };

        return { voyages, boats };
    }

    /** Creates a departure, gives it a boat, takes off another one, then starts it. */
    function depart(write: WriteRow): string {
        write('voyages', (voyages) => voyages.insert({ id: 'voyage', status: 'ready' } as never));
        write('voyage_boat', (boats) => boats.insert({ id: 'boat', voyage_id: 'voyage' } as never));
        write('voyage_boat', (boats) => boats.delete('old-boat'));
        write('voyages', (voyages) =>
            voyages.update('voyage', (draft) => {
                draft.status = 'underway';
            }),
        );

        return 'voyage';
    }

    it('saves the changes of an action in one transaction, each in its place, and returns its result', async () => {
        const { voyages, boats } = onDevice();
        const applyTransaction = vi.spyOn(InMemoryTransactor.prototype, 'applyTransaction');

        expect(await writeTogether(depart)).toEqual({ value: 'voyage', actionIds: [] });

        expect(applyTransaction).toHaveBeenCalledOnce();
        // The start stays apart from the creation: the server refuses a start before the boats.
        expect(saveAction.mock.calls[0]![0].map(({ type, key, changes }) => [type, key, (changes as { status?: string }).status])).toEqual([
            ['insert', 'voyage', 'ready'],
            ['insert', 'boat', undefined],
            ['delete', 'old-boat', undefined],
            ['update', 'voyage', 'underway'],
        ]);
        expect(voyages.get('voyage')).toMatchObject({ status: 'underway' });
        expect(boats.toArray.map(({ id }) => id)).toEqual(['boat']);
    });

    it('shows the changes at once, and takes all of them back when the device refuses them', async () => {
        const { voyages, boats } = onDevice();
        let refuse!: (error: Error) => void;
        saveAction.mockReturnValue(new Promise((_resolve, reject) => (refuse = reject)));

        const action = writeTogether(depart);
        expect(voyages.get('voyage')).toMatchObject({ status: 'underway' });
        expect(isWritingLocally.value).toBe(true);
        // What a form finds once it follows the rows again.
        const found = vi.fn();
        const stop = watch(isWritingLocally, () => found(voyages.size, boats.toArray.map(({ id }) => id)), { flush: 'sync' });
        refuse(new Error('disk full'));

        await expect(action).rejects.toThrow('disk full');
        expect(voyages.toArray.map(({ id }) => id)).toEqual(['other']);
        expect(boats.toArray.map(({ id }) => id)).toEqual(['old-boat']);
        await vi.waitFor(() => expect(found.mock.calls).toEqual([[1, ['old-boat']]]));
        stop();
    });

    it('saves nothing when the action stops in the middle', async () => {
        const { voyages, boats } = onDevice();

        await expect(
            writeTogether((write) => {
                depart(write);
                throw new Error('no boat');
            }),
        ).rejects.toThrow('no boat');

        expect(saveAction).not.toHaveBeenCalled();
        expect(voyages.toArray.map(({ id }) => id)).toEqual(['other']);
        expect(boats.toArray.map(({ id }) => id)).toEqual(['old-boat']);
    });

    it('refuses a change made after the action was saved', async () => {
        onDevice();
        let late!: WriteRow;

        await writeTogether((write) => {
            late = write;
        });

        expect(() => depart(late)).toThrow('remove the `await`');
    });

    it('says that the data is not ready without a database', async () => {
        mocks.context = { powerSyncDbRef: shallowRef(null), collections: {} };

        await expect(writeTogether(depart)).rejects.toThrow('The data on this device is not ready.');
    });
});

describe('the program of an action', () => {
    const names = () => saveAction.mock.lastCall![0].map(({ metadata }) => metadata);

    function open(activeProgramId: string) {
        mocks.context = {
            activeProgramIdRef: ref(activeProgramId),
            powerSyncDbRef: shallowRef({}),
            collections: {
                guides: shallowRef(localCollection([guide])),
                programs: shallowRef(localCollection([{ id: 'program-1', name: 'Dockside' }])),
                voyages: shallowRef(localCollection([{ id: 'voyage' }])),
                voyage_boat: shallowRef(localCollection([{ id: 'boat', voyage_id: 'voyage' }])),
            },
        };
    }

    it('is the open one, for a row that does not have it', async () => {
        open('program-1');

        await writeLocally('voyage_boat', (boats) => boats.delete('boat'));

        expect(names()).toEqual([{ action_program_id: 'program-1' }]);
    });

    it('is the one of its rows, wherever staff went meanwhile, and goes with what the change already said', async () => {
        open('program-2');

        await writeTogether((write) => {
            write('voyage_boat', (boats) => boats.delete('boat'));
            write('voyages', (voyages) => voyages.delete('voyage', { metadata: { seen_passenger_ids: [] } }));
            write('guides', (guides) => guides.delete('guide-1'));
        });

        expect(names()).toEqual([
            { action_program_id: 'program-1' },
            { seen_passenger_ids: [], action_program_id: 'program-1' },
            { action_program_id: 'program-1' },
        ]);
    });

    it('is the program itself when it changes', async () => {
        open('');

        await writeLocally('programs', (programs) => programs.delete('program-1'));

        expect(names()).toEqual([{ action_program_id: 'program-1' }]);
    });

    it('is left out when nothing tells it', async () => {
        open('');

        await writeLocally('voyage_boat', (boats) => boats.delete('boat'));

        expect(names()).toEqual([undefined]);
    });

    it('stays in the queue, whatever the table', () => {
        const untracked = Object.entries(appPowerSyncSchema.props)
            .filter(([, { localOnly, trackMetadata }]) => !localOnly && !trackMetadata)
            .map(([table]) => table);

        // The app never writes there.
        expect(untracked).toEqual(['program_user']);
    });
});

describe('the number of an action', () => {
    /** Queues these rows, like PowerSync does with a trigger on each table. */
    function open(...queued: number[]) {
        const { db, all } = createTestDatabase();
        mocks.context = { powerSyncDbRef: shallowRef(db), collections: { guides: shallowRef(localCollection([guide])) } };
        vi.spyOn(InMemoryTransactor.prototype, 'applyTransaction').mockImplementation(async function (this: InMemoryTransactor) {
            await this.options.database.writeTransaction(async (tx) => {
                for (const txId of queued) {
                    await tx.execute('INSERT INTO ps_crud (data, tx_id) VALUES (?, ?)', ['{}', txId]);
                }
            });
        });

        return { db, all };
    }
    const deleteGuide = () => writeLocally('guides', (guides) => guides.delete('guide-1'));

    it('is the one that its changes have in the queue', async () => {
        const { db } = open(7, 7);
        await db.execute('INSERT INTO ps_crud (data, tx_id) VALUES (?, ?)', ['{}', 6]);

        await expect(deleteGuide()).resolves.toEqual({ value: undefined, actionIds: [7] });
    });

    it('is missing when nothing goes to the server, even while others wait', async () => {
        const { db } = open();
        await db.execute('INSERT INTO ps_crud (data, tx_id) VALUES (?, ?)', ['{}', 6]);

        await expect(deleteGuide()).resolves.toEqual({ value: undefined, actionIds: [] });
    });
});
