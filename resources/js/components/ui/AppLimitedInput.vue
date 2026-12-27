<template>
    <!-- Not `maxlength`: a browser cuts a pasted text without saying so. -->
    <q-input ref="inputRef" v-model="model" :rules="[maxLengthRule(maxLength, t, savedText)]">
        <template #counter>{{ characterCount(model) }} / {{ maxLength }}</template>
    </q-input>
</template>

<script setup lang="ts">
import type { QInput, QInputProps } from 'quasar';
import { useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { characterCount, maxLengthRule } from '../../validation/text-length';

interface Props extends /* @vue-ignore */ Omit<QInputProps, 'modelValue' | 'onUpdate:modelValue' | 'rules' | 'maxlength'> {
    maxLength: number;
    /** What the record already has, accepted as it is: it may be older than the limit. */
    savedText?: string;
}

/** The other ones go to the `q-input`. */
defineProps<Props>();

const model = defineModel<string>({
    required: true,
    // An emptied `q-input` may give null.
    set: (text: string | null) => text ?? '',
});

const { t } = useI18n();

const inputRef = useTemplateRef<QInput>('inputRef');

/** For a dialog without a form: whether the text is accepted. Otherwise the field says why, and takes the focus. */
function validate(): boolean {
    const isAccepted = inputRef.value?.validate() === true;
    if (!isAccepted) {
        inputRef.value?.focus();
    }
    return isAccepted;
}

defineExpose({ validate });
</script>
