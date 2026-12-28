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
import { provide, ref, useTemplateRef } from 'vue';
import { focusFirstInvalidField } from '../../validation/focus-first-invalid-field';
import { formSendingKey } from '../../validation/form-sending';

/**
 * A form, with an `AppSubmitButton` in it. It shows every error in the language of the app, not in the bubble of the
 * browser, and after a refused submit it goes to the first field to correct.
 */
const props = defineProps<{
    /** Return the promise of the work, as `handleSubmit()` does: the button shows it, and what it refuses is known. */
    onSubmit: (event?: Event) => unknown;
    /** For a form that also has `rules` on its fields: they refused, so `@submit` is not called. Show the other errors. */
    onRefused?: () => unknown;
}>();

const quasarForm = useTemplateRef<QForm>('quasarForm');
const isSending = ref(false);

async function work(submit: () => unknown): Promise<void> {
    // Enter in a field does not always go through the button.
    if (isSending.value) {
        return;
    }
    const focused = document.activeElement;
    isSending.value = true;
    try {
        await submit();
    } finally {
        isSending.value = false;
        // Only now: the fields are often disabled while the form is sent, and cannot take the focus.
        const isRefused = await focusFirstInvalidField(quasarForm.value);
        // They cannot keep it either, nor take it back from a confirmation.
        if (!isRefused && quasarForm.value && document.activeElement === document.body && focused instanceof HTMLElement) {
            focused.focus();
        }
    }
}

async function onRulesRefused(): Promise<void> {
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
