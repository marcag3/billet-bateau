import { nextTick, type ComponentPublicInstance } from 'vue';

/**
 * For a refused submit: shows the first field with an error, which may be out of view.
 *
 * @param form Or a component around the fields, for a dialog without a form.
 */
export async function focusFirstInvalidField(form: ComponentPublicInstance | null): Promise<void> {
    await nextTick();
    (form?.$el as HTMLElement | undefined)?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}
