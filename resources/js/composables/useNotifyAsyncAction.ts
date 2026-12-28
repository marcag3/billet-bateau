import { useQuasar } from 'quasar';
import type { SavedChange } from '../powersync/local-writes';
import { describeError } from '../utilities/describe-error';

export type NotifyAsyncActionOptions = {
    successMessage: string;
    errorGeneric: string;
};

/**
 * Tells people what became of a request that the server answered. A change that this device saves goes through
 * `useChangeAnnouncement()`: the server has not answered it yet.
 */
export function useNotifyAsyncAction() {
    const $q = useQuasar();

    function notifyDone(message: string): void {
        $q.notify({ type: 'positive', message });
    }

    async function runWithNotify<T>(
        request: () => Promise<T extends SavedChange<unknown> ? never : T>,
        { successMessage, errorGeneric }: NotifyAsyncActionOptions,
    ): Promise<void> {
        try {
            await request();
            notifyDone(successMessage);
        } catch (error: unknown) {
            $q.notify({
                type: 'negative',
                message: describeError(error, errorGeneric),
            });
        }
    }

    return { runWithNotify, notifyDone };
}
