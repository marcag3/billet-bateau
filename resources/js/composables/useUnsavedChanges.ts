import { onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router';
import { isWritingLocally } from '../powersync/writes-in-progress';
import { useConfirmDialog } from './useConfirmDialog';

/**
 * Asks before the changes of a form are lost, when something waits for `confirmDiscard()` before it closes the form.
 *
 * During a save, the question would be wrong: giving up the changes does not stop it, and the device may still refuse
 * it. The answer waits for its end: nothing is left to lose, or the form stays and asks.
 *
 * @param unsaved What would be lost, one text for each line. Empty when nothing would.
 * @param isSaving Whether the form is being saved.
 */
export function useDiscardQuestion(unsaved: () => string[], isSaving: () => boolean) {
    const { t } = useI18n();
    const { confirm } = useConfirmDialog();

    let answer: Promise<boolean> | null = null;
    /** Its changes went with it, and nobody would tell the end of its save. */
    const isGone = ref(false);
    onBeforeUnmount(() => {
        isGone.value = true;
    });

    /** A form follows its saved row once the other writes of this tab are over too. */
    const mustWait = (): boolean => isSaving() || isWritingLocally.value;

    /** After the forms have followed the saved row: `unsaved()` then says what is left. */
    function endOfSave(): Promise<void> {
        return new Promise((resolve) => {
            const stop = watch(
                () => mustWait() && !isGone.value,
                (isStillSaving) => {
                    if (!isStillSaving) {
                        stop();
                        resolve();
                    }
                },
                { flush: 'post' },
            );
        });
    }

    async function ask(): Promise<boolean> {
        if (mustWait()) {
            await endOfSave();
        }
        const message = unsaved();
        if (isGone.value || message.length === 0) {
            return true;
        }

        return new Promise<boolean>((resolve) => {
            confirm({
                title: t('unsavedChanges.title'),
                message,
                okLabel: t('unsavedChanges.discard'),
                cancelLabel: t('unsavedChanges.keepEditing'),
                isDestructive: true,
                onOk: () => resolve(true),
                onCancel: () => resolve(false),
            });
        });
    }

    /** Resolves to true when nothing is left to lose. */
    function confirmDiscard(): Promise<boolean> {
        if (unsaved().length === 0) {
            return Promise.resolve(true);
        }

        answer ??= ask().finally(() => {
            answer = null;
        });

        return answer;
    }

    return { confirmDiscard };
}

/**
 * The same for a form in a page. Leaving the page asks by itself, with the Back button of the browser or of the phone
 * too. Whatever else closes the form has to wait for `confirmDiscard()`.
 */
export function useUnsavedChanges(...form: Parameters<typeof useDiscardQuestion>) {
    const { confirmDiscard } = useDiscardQuestion(...form);

    onBeforeRouteLeave(confirmDiscard);
    /** The same page for another day keeps its form, for another booking it does not. */
    onBeforeRouteUpdate((to, from) =>
        Object.keys(to.params).every((name) => String(to.params[name]) === String(from.params[name]))
            ? true
            : confirmDiscard(),
    );

    return { confirmDiscard };
}
