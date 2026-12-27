<template>
    <!-- Not `type="number"`: a browser can turn « 2,5 » into 25, or hide from the form what it cannot read. -->
    <q-input v-model="typed" v-bind="{ inputmode: 'numeric' }" />
</template>

<script setup lang="ts">
import type { QInputProps } from 'quasar';
import { computed } from 'vue';
import { parseWholeNumber } from '../../validation/zod-fields';

/** All of them go to the `q-input`. */
defineProps</* @vue-ignore */ Omit<QInputProps, 'modelValue' | 'onUpdate:modelValue' | 'type'>>();

/** What is typed stays a text while it is not a whole number, or has too many digits for one: the form refuses it. */
const model = defineModel<number | string | null>({ required: true });

const typed = computed({
    get: () => model.value,
    set: (text) => {
        const number = parseWholeNumber(text);
        model.value = Number.isNaN(number) || number === Number.MAX_SAFE_INTEGER ? text : number;
    },
});
</script>
