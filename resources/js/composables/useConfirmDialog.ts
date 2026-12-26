import { useQuasar } from 'quasar';
import AppConfirmDialog from '../components/molecules/AppConfirmDialog.vue';

export type ConfirmDialogTextField = { label: string; hint: string; maxLength: number };

export type ConfirmDialogOptions = {
    title: string;
    /** What the action reaches: one text, or one for each line. */
    message: string | string[];
    /** A verb that names the action, such as « Annuler la sortie ». */
    okLabel: string;
    /** What stays as it is, such as « Garder la sortie ». Never « Annuler » when the action cancels something. */
    cancelLabel: string;
    /** Red button, and the focus starts on the other one. */
    isDestructive: boolean;
    /** Not destructive, but a slip would matter: the focus starts on the other button here too. */
    startsOnCancel?: boolean;
    /** An optional text to enter, that `onOk` receives trimmed. */
    textField?: ConfirmDialogTextField;
    onOk: (text: string) => void | Promise<void>;
    onCancel?: () => void;
};

/** Escape, a click outside and leaving the page all give up the action. */
export function useConfirmDialog() {
    const $q = useQuasar();

    function confirm({ onOk, onCancel = () => {}, ...componentProps }: ConfirmDialogOptions): void {
        // eslint-disable-next-line no-restricted-properties -- The one place that opens it.
        $q.dialog({ component: AppConfirmDialog, componentProps })
            .onOk((text: string) => {
                void Promise.resolve(onOk(text));
            })
            .onCancel(onCancel);
    }

    return { confirm };
}
