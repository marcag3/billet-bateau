import { useQuasar } from 'quasar';
import { nextTick } from 'vue';
import AppConfirmDialog from '../components/molecules/AppConfirmDialog.vue';
import { keepFocusNear } from '../utilities/focus-after-removal';

export type ConfirmDialogTextField = { label: string; hint: string; maxLength: number };

type Question = {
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
    onCancel?: () => void;
    /** Once the question is closed, whatever the answer. */
    onClose?: () => void;
};

type Answer =
    | {
          textField?: undefined;
          /** Return the promise of the action: once it is over, the focus goes back to the button that asked. */
          onOk: () => void | Promise<unknown>;
      }
    | {
          /** An optional text to enter, that `onOk` receives trimmed. */
          textField: ConfirmDialogTextField;
          /** Returns whether the device saved it: the question only closes then, with the text that staff typed. */
          onOk: (text: string) => Promise<boolean>;
      };

export type ConfirmDialogOptions = Question & Answer;

/** The buttons whose action is under way. A second Enter reaches them once the question is closed. */
const busyButtons = new WeakSet<Element>();

/** Escape, a click outside and leaving the page all give up the action. So does a button whose last action is not over. */
export function useConfirmDialog() {
    const $q = useQuasar();

    function confirm(options: ConfirmDialogOptions): void {
        const { onOk: _onOk, onCancel = () => {}, onClose = () => {}, ...question } = options;
        // A typed text is sent before the question closes, and there is nothing left to do after.
        const [send, action] =
            options.textField === undefined ? [undefined, options.onOk] : [options.onOk, () => {}];
        const opener = document.activeElement ?? document.body;
        if (busyButtons.has(opener)) {
            onCancel();
            onClose();
            return;
        }
        const restoreFocus = keepFocusNear(opener);

        async function act(): Promise<void> {
            // Without a focus, nobody knows which button it was.
            if (opener !== document.body) {
                busyButtons.add(opener);
            }
            try {
                await action();
            } finally {
                busyButtons.delete(opener);
                // The button is grey until the page is drawn again.
                await nextTick();
                restoreFocus();
            }
        }

        // eslint-disable-next-line no-restricted-properties -- The one place that opens it.
        $q.dialog({ component: AppConfirmDialog, componentProps: { ...question, send } })
            .onOk(() => {
                onClose();
                void act();
            })
            .onCancel(() => {
                onCancel();
                onClose();
            });
    }

    return { confirm };
}
