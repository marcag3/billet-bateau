<template>
    <q-select
        :model-value="modelValue"
        outlined
        emit-value
        map-options
        use-input
        input-debounce="200"
        :options="filteredOptions"
        :label="label"
        :disable="disable"
        :loading="loading"
        :error="error"
        :error-message="errorMessage"
        @filter="onFilter"
        @update:model-value="onModelValueUpdate"
    />
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { useCountryOptions, type CountryOption } from '../../composables/useCountryOptions';
import { filterRowsBySearch } from '../../utilities/text-search';

defineProps<{
    modelValue: string;
    label: string;
    disable?: boolean;
    error?: boolean;
    errorMessage?: string;
}>();

const emit = defineEmits<{
    'update:modelValue': [value: string];
}>();

const { options, loading } = useCountryOptions();
const filteredOptions = ref<CountryOption[]>([]);

watch(
    options,
    (next) => {
        filteredOptions.value = next;
    },
    { immediate: true },
);

function onFilter(
    inputValue: string,
    update: (callback: () => void) => void,
): void {
    update(() => {
        filteredOptions.value = filterRowsBySearch(options.value, inputValue, [({ label }) => label]);
    });
}

function onModelValueUpdate(value: string | null): void {
    emit('update:modelValue', value != null ? String(value) : '');
}
</script>
