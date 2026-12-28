<template>
    <q-select
        ref="selectRef"
        :model-value="modelValue"
        :options="resolvedOptions"
        :loading="options === null"
        :display-value="options === null ? '' : undefined"
        :label="label"
        :hint="hint"
        :disable="disable"
        emit-value
        map-options
        outlined
        :clearable="clearable"
        :use-input="filterable"
        :input-debounce="filterable ? inputDebounce : undefined"
        v-bind="attrs"
        @update:model-value="$emit('update:modelValue', $event)"
        @filter="onFilter"
    >
        <template v-if="$slots.after" #after>
            <slot name="after" />
        </template>
        <template v-if="$slots.before" #before>
            <slot name="before" />
        </template>
        <template v-if="$slots.error" #error>
            <slot name="error" />
        </template>
    </q-select>
</template>

<script setup lang="ts">
import { computed, ref, useAttrs, useTemplateRef, watch } from 'vue';
import type { QSelect } from 'quasar';

defineOptions({
    inheritAttrs: false,
});

const props = withDefaults(
    defineProps<{
        modelValue: string | number | null;
        /** Null while they load: the field then shows no value rather than an id. */
        options: readonly Record<string, unknown>[] | null;
        label?: string;
        hint?: string;
        disable?: boolean;
        /** Client-side filter on `option.label` (case-insensitive). */
        filterable?: boolean;
        clearable?: boolean;
        /** Milliseconds when `filterable` is true. */
        inputDebounce?: number;
    }>(),
    {
        label: undefined,
        hint: undefined,
        disable: false,
        filterable: false,
        clearable: true,
        inputDebounce: 0,
    },
);

defineEmits<{
    (e: 'update:modelValue', value: string | number | null | undefined): void;
}>();

const attrs = useAttrs();

const selectRef = useTemplateRef<QSelect>('selectRef');
defineExpose({ focus: () => selectRef.value?.focus() });

const filteredOptions = ref<Record<string, unknown>[]>([]);

watch(
    () => props.options,
    (next) => {
        filteredOptions.value = [...(next ?? [])];
    },
    { deep: true, immediate: true },
);

const resolvedOptions = computed(() =>
    props.filterable ? filteredOptions.value : (props.options ?? []),
);

function onFilter(
    val: string,
    update: (arg: () => void, ref?: () => void) => void,
) {
    if (!props.filterable) {
        // Quasar can treat `@filter` as the `onFilter` prop; `update()` must run or the menu never opens.
        update(() => {});
        return;
    }
    update(() => {
        const needle = String(val).toLowerCase();
        filteredOptions.value = (props.options ?? []).filter((opt) =>
            String((opt as { label?: string }).label ?? '')
                .toLowerCase()
                .includes(needle),
        );
    });
}
</script>
