import { useQuasar } from 'quasar';
import { useI18n } from 'vue-i18n';
import { watchActionAnswer } from '../powersync/action-answers';
import type { SavedChange } from '../powersync/local-writes';
import { powerSyncDbRef } from '../powersync/powersync-runtime-state';
import { syncState } from '../powersync/sync-health-state';
import { describeError } from '../utilities/describe-error';
import { NothingLeftToDoError } from '../utilities/user-facing-error';

export type ChangeAnnouncement<T = unknown> = {
    /** How to name the change while the server has not answered: « Supprimé sur cet appareil. … » */
    kind: 'saved' | 'deleted' | 'cancelled';
    /** Once the server accepted it, or a part of it. */
    done: string | ((value: T, refusedCount: number) => string);
    /** What staff should know besides, whether the server has answered or not. Empty when there is nothing. */
    note?: (value: T) => string;
    /** When this device could not save it. */
    errorGeneric: string;
    /** A button on the announcement, which then stays longer. */
    action?: {
        label: string;
        /** What the button acts on: several of these announcements can be on screen. */
        caption: string;
        handler: (value: T) => void;
    };
    /**
     * Only for whoever boards: they are on the boat, whatever the server answers, and staff take the next guest at
     * once. See `docs/adr/0001-seats-derived-from-manifest.md`.
     */
    isTrueAtOnce?: boolean;
};

/** Most answers come sooner: staff then read a single message. */
export const ANSWER_PATIENCE_MS = 2_500;

/** Long enough to read the announcement and to reach its button with the keyboard. */
const ACTION_TIMEOUT_MS = 20_000;

/**
 * The one way to tell staff what becomes of a change that this device saves. It follows the change after staff leave
 * the page:
 *
 * - without a network, it is saved on this device and waits;
 * - it is done once the server accepted it, never before;
 * - refused, this announcement goes, and the one of `upload-notices.ts` takes its place.
 *
 * An answer that comes once the announcement has left the screen says nothing more, unless it is a refusal: the sync
 * status tells what still waits.
 */
export function useChangeAnnouncement() {
    const $q = useQuasar();
    const { t } = useI18n();

    function actionButtons<T>(value: T, action: ChangeAnnouncement<T>['action']) {
        if (action === undefined) {
            return {};
        }
        let isActionDone = false;

        return {
            caption: action.caption,
            timeout: ACTION_TIMEOUT_MS,
            // Quasar would replace an identical notification, and its button with it.
            group: false,
            multiLine: false,
            actions: [
                {
                    label: action.label,
                    color: 'white',
                    noCaps: true,
                    class: 'min-h-11!',
                    // The button stays a moment after a click: a double click counts once.
                    handler: () => {
                        if (!isActionDone) {
                            isActionDone = true;
                            action.handler(value);
                        }
                    },
                },
                {
                    icon: 'close',
                    color: 'white',
                    round: true,
                    class: 'min-h-11! min-w-11!',
                    'aria-label': t('common.close'),
                },
            ],
        };
    }

    /** For a change already saved. It says nothing of a device that could not save it. */
    function announce<T>({ value, actionIds }: SavedChange<T>, announcement: Omit<ChangeAnnouncement<T>, 'errorGeneric'>): void {
        const { kind, done, isTrueAtOnce = false } = announcement;
        const buttons = actionButtons(value, announcement.action);
        const note = announcement.note?.(value) ?? '';
        const withNote = (message: string): string => (note === '' ? message : `${message} ${note}`);
        const doneNotice = (refusedCount: number) => ({
            type: 'positive',
            message: withNote(typeof done === 'function' ? done(value, refusedCount) : done),
        });
        const db = powerSyncDbRef.value;
        if (db === null || actionIds.length === 0 || isTrueAtOnce) {
            $q.notify({ ...doneNotice(0), ...buttons });
            return;
        }

        let waitingNotice: ReturnType<typeof $q.notify> | null = null;
        let isOnScreen = false;
        const sayThatItWaits = (): void => {
            if (powerSyncDbRef.value !== db) {
                return;
            }
            isOnScreen = true;
            waitingNotice = $q.notify({
                type: 'info',
                message: withNote(t(`sync.announcements.${kind}${syncState.value.isNetworkMissing ? 'Offline' : 'Unanswered'}`)),
                ...buttons,
                // The answer changes this notification.
                group: false,
                onDismiss: () => {
                    isOnScreen = false;
                },
            });
        };

        let patience: ReturnType<typeof setTimeout> | undefined;
        if (syncState.value.isNetworkMissing) {
            sayThatItWaits();
        } else {
            patience = setTimeout(sayThatItWaits, ANSWER_PATIENCE_MS);
        }

        watchActionAnswer(db, actionIds, (refusedCount) => {
            clearTimeout(patience);
            const isRefused = refusedCount === actionIds.length;
            if (waitingNotice === null) {
                if (!isRefused) {
                    $q.notify({ ...doneNotice(refusedCount), ...buttons });
                }
            } else if (isOnScreen && isRefused) {
                waitingNotice();
            } else if (isOnScreen) {
                waitingNotice(doneNotice(refusedCount));
            }
        });
    }

    /**
     * Saves a change, then tells staff what becomes of it.
     *
     * @returns What the change returns, as soon as this device saved it. Nothing when it could not: staff were told why.
     */
    async function saveAndAnnounce<T>(
        save: () => Promise<SavedChange<T>>,
        announcement: ChangeAnnouncement<T>,
    ): Promise<T | undefined> {
        let change;
        try {
            change = await save();
        } catch (error: unknown) {
            $q.notify({ type: 'negative', message: describeError(error, announcement.errorGeneric) });
            return undefined;
        }
        announce(change, announcement);

        return change.value;
    }

    /**
     * The same for a dialog that stays open until its answer is saved.
     *
     * @returns Whether it can close: the device saved the change, or another try would change nothing.
     */
    async function saveUntilOver<T>(
        save: () => Promise<SavedChange<T>>,
        announcement: ChangeAnnouncement<T>,
    ): Promise<boolean> {
        let isOver = false;
        await saveAndAnnounce(async () => {
            try {
                const change = await save();
                isOver = true;

                return change;
            } catch (error: unknown) {
                isOver = error instanceof NothingLeftToDoError;
                throw error;
            }
        }, announcement);

        return isOver;
    }

    return { announce, saveAndAnnounce, saveUntilOver };
}
