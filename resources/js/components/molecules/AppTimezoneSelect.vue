<template>
    <q-select
        :model-value="selected"
        outlined
        emit-value
        use-input
        input-debounce="200"
        :options="shownOptions"
        :label="label"
        :hint="hint"
        :disable="disable"
        :error="error"
        :error-message="errorMessage"
        @filter="onFilter"
        @update:model-value="onModelValueUpdate"
    />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { timezoneOption, useTimezoneOptions } from '../../composables/useTimezoneOptions';
import { filterRowsBySearch } from '../../utilities/text-search';

const props = defineProps<{
    modelValue: string;
    label: string;
    hint?: string;
    disable?: boolean;
    error?: boolean;
    errorMessage?: string;
}>();

const emit = defineEmits<{
    'update:modelValue': [value: string];
}>();

const { locale } = useI18n();
const { options } = useTimezoneOptions();

/** With its label, as the saved time zone may not be in the list. */
const selected = computed(() => (props.modelValue === '' ? null : timezoneOption(props.modelValue, String(locale.value))));

/** `null` until the menu opens. */
const searchText = ref<string | null>(null);
const shownOptions = computed(() =>
    searchText.value === null
        ? []
        : filterRowsBySearch(options.value, searchText.value, [({ label }) => label, ({ value }) => value]),
);

function onFilter(
    inputValue: string,
    update: (callback: () => void) => void,
): void {
    update(() => {
        searchText.value = inputValue;
    });
}

function onModelValueUpdate(value: string | null): void {
    emit('update:modelValue', value ?? '');
}
</script>
