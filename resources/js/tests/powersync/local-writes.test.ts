import { beforeEach, expect, it, vi } from 'vitest';
import { shallowRef } from 'vue';
import { readyCollection, writeLocally } from '../../powersync/local-writes';
import { setLocale } from '../../utilities/i18n';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({ collections: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => ({ collections: mocks.collections }),
}));

const guide = { id: 'guide-1', program_id: 'program-1', name: 'Marie', staff_user_id: null };

let saveUpdate: () => Promise<void>;

beforeEach(() => {
    saveUpdate = async () => undefined;
    mocks.collections = { guides: shallowRef(localCollection([guide], () => saveUpdate())) };
});

it('waits until the device has saved the write', async () => {
    let finish: () => void = () => undefined;
    saveUpdate = () => new Promise((resolve) => (finish = resolve));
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
    saveUpdate = () => Promise.reject(new Error('disk full'));

    await expect(
        writeLocally('guides', (guides) =>
            guides.update('guide-1', (draft) => {
                draft.name = 'Luc';
            }),
        ),
    ).rejects.toThrow('disk full');

    expect(readyCollection('guides').get('guide-1')?.name).toBe('Marie');
});

it('rejects, rather than throws, when the change itself is refused', async () => {
    const write = writeLocally('guides', (guides) => guides.delete('unknown'));

    await expect(write).rejects.toThrow();
});

it.each([
    ['fr', 'Les données de cet appareil ne sont pas prêtes. Réessayez dans un instant.'],
    ['en', 'The data on this device is not ready. Try again in a moment.'],
])('says in %s that the data is not ready', async (locale, message) => {
    setLocale(locale);
    mocks.collections = { guides: shallowRef(null) };
    const write = vi.fn();

    await expect(writeLocally('guides', write)).rejects.toThrow(message);

    expect(write).not.toHaveBeenCalled();
});
