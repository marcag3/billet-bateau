import { useQuasar } from 'quasar';
import { useI18n } from 'vue-i18n';
import { describeError } from '../utilities/describe-error';

export type NotifyAsyncActionOptions<T = unknown> = {
    /** Or what makes it from the result of the work. */
    successMessage?: string | ((result: T) => string);
    /** A button on the success notification, which then stays longer. */
    successAction?: {
        label: string;
        /** What the button acts on: several of these notifications can be on screen. */
        caption: string;
        handler: (result: T) => void;
    };
    errorGeneric: string;
};

/** Long enough to read the notification and to reach its button with the keyboard. */
const ACTION_TIMEOUT_MS = 20_000;

/**
 * Run async work with success + error notifications (e.g. form submit, mutations).
 */
export function useNotifyAsyncAction() {
    const $q = useQuasar();
    const { t } = useI18n();

    async function runWithNotify<T>(
        fn: () => Promise<T>,
        opts: NotifyAsyncActionOptions<T>,
    ): Promise<T | undefined> {
        try {
            const result = await fn();
            const { successMessage, successAction } = opts;
            let isActionDone = false;
            if (successMessage) {
                $q.notify({
                    type: 'positive',
                    message: typeof successMessage === 'function' ? successMessage(result) : successMessage,
                    ...(successAction && {
                        caption: successAction.caption,
                        timeout: ACTION_TIMEOUT_MS,
                        // Quasar would replace an identical notification, and its button with it.
                        group: false,
                        multiLine: false,
                        actions: [
                            {
                                label: successAction.label,
                                color: 'white',
                                noCaps: true,
                                class: 'min-h-11!',
                                // The button stays a moment after a click: a double click counts once.
                                handler: () => {
                                    if (!isActionDone) {
                                        isActionDone = true;
                                        successAction.handler(result);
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
                    }),
                });
            }
            return result;
        } catch (error: unknown) {
            $q.notify({
                type: 'negative',
                message: describeError(error, opts.errorGeneric),
            });
        }
    }

    return { runWithNotify };
}
