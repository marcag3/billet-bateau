import { useI18n } from 'vue-i18n';
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router';
import { useConfirmDialog } from './useConfirmDialog';

/**
 * Asks before the changes of a form are lost. Leaving the page asks by itself, with the Back button of the
 * browser or of the phone too. Whatever else closes the form has to wait for `confirmDiscard()`.
 *
 * @param unsaved What would be lost, one text for each line. Empty when nothing would.
 */
export function useUnsavedChanges(unsaved: () => string[]) {
    const { t } = useI18n();
    const { confirm } = useConfirmDialog();

    let answer: Promise<boolean> | null = null;

    /** Resolves to true when nothing is left to lose. */
    function confirmDiscard(): Promise<boolean> {
        const message = unsaved();
        if (message.length === 0) {
            return Promise.resolve(true);
        }

        answer ??= new Promise<boolean>((resolve) => {
            confirm({
                title: t('unsavedChanges.title'),
                message,
                okLabel: t('unsavedChanges.discard'),
                cancelLabel: t('unsavedChanges.keepEditing'),
                isDestructive: true,
                onOk: () => resolve(true),
                onCancel: () => resolve(false),
            });
        }).finally(() => {
            answer = null;
        });

        return answer;
    }

    onBeforeRouteLeave(confirmDiscard);
    /** The same page for another day keeps its form, for another booking it does not. */
    onBeforeRouteUpdate((to, from) =>
        Object.keys(to.params).every((name) => String(to.params[name]) === String(from.params[name]))
            ? true
            : confirmDiscard(),
    );

    return { confirmDiscard };
}
