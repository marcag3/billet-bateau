<template>
    <!-- eslint-disable-next-line vue/no-restricted-syntax -- The one place that gives a label to a missing row. -->
    <q-select
        v-model="model"
        :options="options ?? []"
        :loading="options === null"
        :option-label="labelOf"
        multiple
        use-chips
        emit-value
        map-options
    />
</template>

<script setup lang="ts">
import type { QSelectProps } from 'quasar';

type MultiSelectOption = { label: string; value: string };

interface Props extends /* @vue-ignore */ Omit<QSelectProps, 'modelValue' | 'onUpdate:modelValue' | 'options' | 'optionLabel'> {
    /** Null while they load. */
    options: MultiSelectOption[] | null;
    /** What to show for a chosen row that is gone. */
    missingLabel: string;
}

/** The other ones go to the `q-select`. */
const props = defineProps<Props>();

/** The ids of the chosen rows. One that still loads or is gone stays chosen. */
const model = defineModel<string[]>({ required: true });

/** Quasar gives the id itself when no option has it. */
function labelOf(option: MultiSelectOption | string): string {
    if (typeof option !== 'string') {
        return option.label;
    }
    return props.options === null ? '…' : props.missingLabel;
}
</script>
