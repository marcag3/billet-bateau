import { beforeEach, expect, it, vi } from 'vitest';
import { shallowRef } from 'vue';
import { writeTogether, type WriteRow } from '../../powersync/write-together';
import { InMemoryTransactor, saveAction } from '../mocks/in-memory-transactor';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => mocks.context }));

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

beforeEach(() => {
    saveAction.mockReset().mockResolvedValue();
});

it('saves the changes of an action in one transaction, each in its place, and returns its result', async () => {
    const { voyages, boats } = onDevice();
    const applyTransaction = vi.spyOn(InMemoryTransactor.prototype, 'applyTransaction');

    expect(await writeTogether(depart)).toBe('voyage');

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
    refuse(new Error('disk full'));

    await expect(action).rejects.toThrow('disk full');
    expect(voyages.toArray.map(({ id }) => id)).toEqual(['other']);
    expect(boats.toArray.map(({ id }) => id)).toEqual(['old-boat']);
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
