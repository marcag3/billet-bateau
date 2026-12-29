<template>
    <!-- eslint-disable-next-line vue/no-restricted-syntax -- With `AppSingleSelect`, the only ones that give a label to a missing row. -->
    <q-select
        v-model="model"
        :options="rows ?? []"
        :loading="isLoading"
        :option-label="optionLabel"
        multiple
        use-chips
        emit-value
        map-options
    />
</template>

<script setup lang="ts">
import type { QSelectProps } from 'quasar';
import { useSelectChoices, type SelectChoices, type SelectOption } from '../../composables/useSelectChoices';

/** The other ones go to the `q-select`. */
const props = defineProps<
    SelectChoices & /* @vue-ignore */ Omit<QSelectProps, 'modelValue' | 'onUpdate:modelValue' | 'options' | 'optionLabel'>
>();

/** The ids of the chosen rows. One that still loads or is gone stays chosen. */
const model = defineModel<string[]>({ required: true });

const { rows, isLoading, labelOf } = useSelectChoices(props);

/** Quasar gives the id itself when no option has it, or the option that had it before. */
function optionLabel(option: SelectOption | string): string {
    return labelOf(typeof option === 'string' ? option : option.value);
}
</script>
