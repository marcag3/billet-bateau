import { useQuasar } from 'quasar';

export type ConfirmDialogOptions = {
    title: string;
    message: string;
    /** Replace OK and Cancel, when "Cancel" could be read as the action itself. */
    okLabel?: string;
    cancelLabel?: string;
    onOk: () => void | Promise<void>;
};

export function useConfirmDialog() {
    const $q = useQuasar();

    function confirm(options: ConfirmDialogOptions): void {
        $q.dialog({
            title: options.title,
            message: options.message,
            ok: options.okLabel === undefined ? true : { flat: true, noCaps: true, label: options.okLabel },
            cancel: options.cancelLabel === undefined ? true : { flat: true, noCaps: true, label: options.cancelLabel },
            persistent: true,
        }).onOk(() => {
            void Promise.resolve(options.onOk());
        });
    }

    return { confirm };
}
