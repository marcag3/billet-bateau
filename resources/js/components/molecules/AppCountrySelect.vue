<template>
    <AppSingleSelect
        :model-value="modelValue"
        :fixed-options="options"
        :missing-label="localizedCountryLabel(modelValue, locale)"
        filterable
        input-debounce="200"
        @update:model-value="emit('update:modelValue', $event ?? '')"
    />
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { localizedCountryLabel, useCountryOptions } from '../../composables/useCountryOptions';
import AppSingleSelect from './AppSingleSelect.vue';

/** The other ones go to the `AppSingleSelect`. */
defineProps<
    { modelValue: string } & /* @vue-ignore */ {
        label: string;
        disable?: boolean;
        error?: boolean;
        errorMessage?: string;
    }
>();

const emit = defineEmits<{
    'update:modelValue': [value: string];
}>();

const { locale } = useI18n();
const { options } = useCountryOptions();
</script>
