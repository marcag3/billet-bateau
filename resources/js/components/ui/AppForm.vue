<!-- eslint-disable vue/no-restricted-syntax -- The only `q-form`. -->
<template>
    <q-form
        ref="quasarForm"
        v-bind="{ novalidate: true }"
        greedy
        no-error-focus
        @submit="(event) => work(() => onSubmit(event))"
        @validation-error="onRulesRefused"
    >
        <slot />
    </q-form>
</template>

<script setup lang="ts">
import type { QForm } from 'quasar';
import { PublicFormContextKey } from 'vee-validate';
import { inject, provide, ref, useTemplateRef } from 'vue';
import { keepFocusDuring } from '../../utilities/focus-keeper';
import { useFormInPage } from '../../composables/useUnsavedChanges';
import { focusFirstInvalidField } from '../../validation/focus-first-invalid-field';
import { formSendingKey } from '../../validation/form-sending';

/**
 * A form, with an `AppSubmitButton` in it. It shows every error in the language of the app, not in the bubble of the
 * browser, and after a refused submit it goes to the first field to correct.
 *
 * It asks before the page changes and loses what is typed. In an `AppFormDialog`, the dialog does it, and asks before it
 * closes too. To leave the page once the form is saved, empty it first (`resetForm()`).
 */
const props = defineProps<{
    /**
     * Whether the form differs from its first values: from `useSavedValues()` or `useFormBaseline()`, with what it keeps
     * elsewhere, such as an image. « not-asked » is for guests and for signing in: what is typed is then lost at once.
     */
    hasChanges: boolean | 'not-asked';
    /** Whether something else than `onSubmit` saves or deletes what it shows. */
    isSaving?: boolean;
    /** Return the promise of the work, as `handleSubmit()` does: the button shows it, and what it refuses is known. */
    onSubmit: (event?: Event) => unknown;
    /**
     * The `rules` of a field refused, so `@submit` is not called. The errors of vee-validate show by themselves: this is
     * for those that the page shows in another way.
     */
    onRefused?: () => unknown;
}>();

const veeForm = inject(PublicFormContextKey, null);
const quasarForm = useTemplateRef<QForm>('quasarForm');
const isSending = ref(false);

if (props.hasChanges !== 'not-asked') {
    useFormInPage({
        hasChanges: () => props.hasChanges === true,
        isSaving: () => isSending.value || props.isSaving,
    });
}

async function work(submit: () => unknown): Promise<void> {
    // Enter in a field does not always go through the button.
    if (isSending.value) {
        return;
    }
    isSending.value = true;
    await keepFocusDuring(quasarForm.value!.$el as HTMLElement, async () => {
        try {
            await submit();
        } finally {
            isSending.value = false;
            // Only now: the fields are often disabled while the form is sent, and cannot take the focus.
            await focusFirstInvalidField(quasarForm.value);
        }
    });
}

/**
 * Only checks: a submit would disable the fields, and Quasar then forgets the errors of their rules. A form without
 * vee-validate, in a page that has it, checks the one of the page: at worst, that one shows its own errors early.
 */
async function onRulesRefused(): Promise<void> {
    veeForm?.setTouched(true);
    await veeForm?.validate();
    await props.onRefused?.();
    await focusFirstInvalidField(quasarForm.value);
}

async function send(submit: () => unknown): Promise<void> {
    if (await quasarForm.value?.validate()) {
        await work(submit);
    }
}

provide(formSendingKey, { isSending, send });
</script>
