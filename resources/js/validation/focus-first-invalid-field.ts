import type { QForm } from 'quasar';
import { nextTick } from 'vue';

/** For a refused submit: shows the first field with an error, which may be out of view. */
export async function focusFirstInvalidField(form: QForm | null): Promise<void> {
    await nextTick();
    (form?.$el as HTMLElement | undefined)?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}
