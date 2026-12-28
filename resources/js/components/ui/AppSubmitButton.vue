<!-- eslint-disable vue/no-restricted-syntax -- The only button that submits. -->
<template>
    <q-btn
        :type="sendWith ? 'button' : 'submit'"
        color="primary"
        :label="label"
        :flat="flat"
        :outline="outline"
        :no-caps="noCaps"
        :loading="isBusy"
        :disable="isGrey"
        @click="sendWith && form.send(sendWith)"
    />
</template>

<script setup lang="ts">
import { computed, inject } from 'vue';
import { formSendingKey } from '../../validation/form-sending';

/** Sends the `AppForm` around it, and shows that by itself. Leave it enabled when the form is not valid. */
const props = defineProps<{
    label: string;
    flat?: boolean;
    outline?: boolean;
    noCaps?: boolean;
    /** For work that the form cannot follow, such as one that the page around does. */
    loading?: boolean;
    /** For another reason than the sending, written next to the button. */
    disable?: boolean;
    /** What this button does instead of the `@submit` of the form. Enter in a field stands for the other button. */
    sendWith?: () => unknown;
}>();

const form = inject(formSendingKey, () => {
    throw new Error('An AppSubmitButton needs an AppForm around it.');
}, true);

const isBusy = computed(() => props.loading || form.isSending.value);
/** Never while it is busy: the browser takes the focus from a disabled button. */
const isGrey = computed(() => props.disable && !isBusy.value);
</script>
