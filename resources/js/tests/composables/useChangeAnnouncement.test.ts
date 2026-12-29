import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick } from 'vue';
import { createI18n } from 'vue-i18n';
import { ANSWER_PATIENCE_MS, useChangeAnnouncement, type ChangeAnnouncement } from '../../composables/useChangeAnnouncement';
import { powerSyncDbRef } from '../../powersync/powersync-runtime-state';
import { UserFacingError } from '../../utilities/user-facing-error';
import en from '../../utilities/locales/en';
import fr from '../../utilities/locales/fr';
import { createTestDatabase } from '../mocks/powersync-database';

type Notice = { type?: string; message?: string; onDismiss?: () => void; actions?: { handler?: () => void }[] };

const mocks = vi.hoisted(() => ({ notify: vi.fn(), isNetworkMissing: { value: false } }));

vi.mock('quasar', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useQuasar: () => ({ notify: mocks.notify }),
}));
vi.mock('../../powersync/sync-health-state', () => ({
    syncState: { get value() { return { isNetworkMissing: mocks.isNetworkMissing.value }; } },
}));

const texts = fr.sync.announcements;
const DELETION: ChangeAnnouncement = { kind: 'deleted', done: 'Bateau supprimé.', errorGeneric: 'Une erreur est survenue.' };

/** The messages on the screen, as Quasar changes and removes them. */
let screen: Notice[];
let database: ReturnType<typeof createTestDatabase>;

const settle = async () => {
    await vi.advanceTimersByTimeAsync(0);
    await nextTick();
};
const onScreen = () => screen.map(({ type, message }) => [type, message]);

function mountPage(locale = 'fr') {
    let announcements!: ReturnType<typeof useChangeAnnouncement>;
    const page = mount(
        defineComponent(() => {
            announcements = useChangeAnnouncement();
            return () => h('div');
        }),
        { global: { plugins: [createI18n({ legacy: false, locale, messages: { en, fr } })] } },
    );

    return { page, ...announcements };
}

/** Saves actions with these numbers, which then wait in the queue. */
async function save(actionIds: number[], announcement: ChangeAnnouncement = DELETION, page = mountPage()) {
    for (const id of actionIds) {
        await database.db.execute('INSERT INTO ps_crud (data, tx_id) VALUES (?, ?)', ['{}', id]);
    }
    await page.saveAndAnnounce(async () => ({ value: undefined, actionIds }), announcement);
    await settle();
}

/** The connector writes the notice of a refusal, then empties the queue. */
async function answer(actionId: number, outcome: 'applied' | 'rejected' | 'kept' | 'warning' = 'applied') {
    if (outcome !== 'applied') {
        database.insert('upload_notices', { id: `${outcome}:${actionId}`, outcome, action_ids: `[${actionId}]` });
    }
    await database.db.execute('DELETE FROM ps_crud WHERE tx_id = ?', [actionId]);
    await settle();
}

const leaveScreen = () => screen.splice(0).forEach(({ onDismiss }) => onDismiss?.());

beforeEach(() => {
    vi.useFakeTimers();
    database = createTestDatabase();
    powerSyncDbRef.value = database.db as never;
    mocks.isNetworkMissing.value = false;
    screen = [];
    mocks.notify.mockReset().mockImplementation((options: Notice) => {
        const notice = { ...options };
        screen.push(notice);

        return (changes?: Notice) => {
            if (changes) {
                Object.assign(notice, changes);
            } else {
                screen.splice(screen.indexOf(notice), 1);
                notice.onDismiss?.();
            }
        };
    });
});

afterEach(() => {
    powerSyncDbRef.value = null;
    vi.useRealTimers();
});

describe('with the network', () => {
    it('says that it is done once the server accepted it, not before', async () => {
        await save([4]);
        await vi.advanceTimersByTimeAsync(ANSWER_PATIENCE_MS - 1);
        expect(onScreen()).toEqual([]);

        await answer(4);
        expect(onScreen()).toEqual([['positive', 'Bateau supprimé.']]);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(onScreen()).toHaveLength(1);
    });

    it('says after a moment that the server has not answered, then changes this message', async () => {
        await save([4]);
        await vi.advanceTimersByTimeAsync(ANSWER_PATIENCE_MS);
        expect(onScreen()).toEqual([['info', texts.deletedUnanswered]]);

        await answer(4);
        expect(onScreen()).toEqual([['positive', 'Bateau supprimé.']]);
    });

    it('adds its note from the start, whatever the server takes to answer', async () => {
        await save([4], { ...DELETION, note: () => 'Sans son moteur.' });
        await vi.advanceTimersByTimeAsync(ANSWER_PATIENCE_MS);
        expect(onScreen()).toEqual([['info', `${texts.deletedUnanswered} Sans son moteur.`]]);

        await answer(4);
        expect(onScreen()).toEqual([['positive', 'Bateau supprimé. Sans son moteur.']]);
    });

    it.each(['rejected', 'kept'] as const)('leaves a change %s to the notice of the refusal', async (outcome) => {
        await save([4]);
        await answer(4, outcome);

        expect(mocks.notify).not.toHaveBeenCalled();
    });

    it('takes its message away when the refusal comes late', async () => {
        await save([4]);
        await vi.advanceTimersByTimeAsync(ANSWER_PATIENCE_MS);
        await answer(4, 'rejected');

        expect(onScreen()).toEqual([]);
    });

    it('counts a change accepted with a warning as done', async () => {
        await save([4]);
        await answer(4, 'warning');

        expect(onScreen()).toEqual([['positive', 'Bateau supprimé.']]);
    });

    it('ignores the answers to other actions', async () => {
        await save([4]);
        await database.db.execute('INSERT INTO ps_crud (data, tx_id) VALUES (?, ?)', ['{}', 5]);
        await answer(5, 'rejected');
        expect(onScreen()).toEqual([]);

        await answer(4);
        expect(onScreen()).toEqual([['positive', 'Bateau supprimé.']]);
    });

    it('goes on after staff leave the page', async () => {
        const page = mountPage();
        await save([4], DELETION, page);
        page.page.unmount();
        await answer(4);

        expect(onScreen()).toEqual([['positive', 'Bateau supprimé.']]);
    });

    it('says nothing after a sign-out, which empties the queue too', async () => {
        await save([4]);
        powerSyncDbRef.value = null;
        await answer(4);
        await vi.advanceTimersByTimeAsync(ANSWER_PATIENCE_MS);

        expect(mocks.notify).not.toHaveBeenCalled();
    });
});

describe('without the network', () => {
    beforeEach(() => {
        mocks.isNetworkMissing.value = true;
    });

    it.each([
        ['fr', 'deleted', 'Supprimé sur cet appareil. À envoyer au retour du réseau.'],
        ['fr', 'saved', 'Enregistré sur cet appareil. À envoyer au retour du réseau.'],
        ['fr', 'cancelled', 'Annulé sur cet appareil. À envoyer au retour du réseau.'],
        ['en', 'deleted', 'Deleted on this device. To be sent once the network is back.'],
    ] as const)('says at once, in %s, that a change (%s) waits', async (locale, kind, message) => {
        await save([4], { ...DELETION, kind }, mountPage(locale));

        expect(onScreen()).toEqual([['info', message]]);
    });

    it('changes this message when the network comes back while staff read it', async () => {
        await save([4]);
        mocks.isNetworkMissing.value = false;
        await answer(4);

        expect(onScreen()).toEqual([['positive', 'Bateau supprimé.']]);
    });

    it('says nothing more when the answer comes hours later', async () => {
        await save([4]);
        leaveScreen();
        await answer(4);

        expect(onScreen()).toEqual([]);
        expect(mocks.notify).toHaveBeenCalledOnce();
    });
});

describe('several actions at once', () => {
    const CLEARED: ChangeAnnouncement = { ...DELETION, done: (_value, refusedCount) => `refusées : ${refusedCount}` };

    it('waits for every answer, then says how many were refused', async () => {
        await save([4, 5, 6], CLEARED);
        await answer(4);
        await answer(5, 'rejected');
        expect(onScreen()).toEqual([]);

        await answer(6);
        expect(onScreen()).toEqual([['positive', 'refusées : 1']]);
    });

    it('says nothing when all of them were refused', async () => {
        await save([4, 5], CLEARED);
        await answer(4, 'rejected');
        await answer(5, 'rejected');

        expect(onScreen()).toEqual([]);
    });
});

it('says at once that a change is done when it has nothing to send', async () => {
    mocks.isNetworkMissing.value = true;
    await save([]);

    expect(onScreen()).toEqual([['positive', 'Bateau supprimé.']]);
});

it('says at once that a guest is on board, whatever the network does', async () => {
    mocks.isNetworkMissing.value = true;
    await save([4], { ...DELETION, kind: 'saved', done: 'Client embarqué.', isTrueAtOnce: true });
    await answer(4, 'rejected');

    expect(onScreen()).toEqual([['positive', 'Client embarqué.']]);
});

it('keeps the button of the announcement while it waits, and runs it once', async () => {
    const handler = vi.fn();
    await save([4], { ...DELETION, action: { label: 'Annuler', caption: 'Rabaska', handler } });
    await vi.advanceTimersByTimeAsync(ANSWER_PATIENCE_MS);

    screen[0]!.actions![0]!.handler!();
    screen[0]!.actions![0]!.handler!();
    await answer(4);

    expect(handler).toHaveBeenCalledOnce();
    expect(screen[0]).toMatchObject({ message: 'Bateau supprimé.', caption: 'Rabaska' });
});

it('says why this device could not save the change, and returns nothing', async () => {
    const { saveAndAnnounce } = mountPage();

    await expect(
        saveAndAnnounce(() => Promise.reject(new UserFacingError('Un voyage utilise ce parcours.')), DELETION),
    ).resolves.toBeUndefined();
    await saveAndAnnounce(() => Promise.reject(new Error('disk full')), DELETION);

    expect(onScreen()).toEqual([
        ['negative', 'Un voyage utilise ce parcours.'],
        ['negative', 'Une erreur est survenue.'],
    ]);
});
