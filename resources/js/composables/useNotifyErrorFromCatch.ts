import { useQuasar } from 'quasar';
import { describeError } from '../utilities/describe-error';

export function useNotifyErrorFromCatch() {
    const $q = useQuasar();

    function notifyError(error: unknown, genericMessage: string): void {
        $q.notify({
            type: 'negative',
            message: describeError(error, genericMessage),
        });
    }

    return { notifyError };
}
