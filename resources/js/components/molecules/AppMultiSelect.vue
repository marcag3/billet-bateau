<template>
    <!-- eslint-disable-next-line vue/no-restricted-syntax -- With `AppSingleSelect`, the only ones that give a label to a missing row. -->
    <q-select
        v-model="model"
        :options="offeredRows"
        :loading="isLoading"
        :hint="notLoadedHint"
        :option-label="optionLabel"
        :rules="allRules"
        reactive-rules
        multiple
        outlined
        use-chips
        emit-value
        map-options
    />
</template>

<script setup lang="ts">
import type { QSelectProps } from 'quasar';
import {
    useSelectChoices,
    type ChoiceRules,
    type SelectChoices,
    type SelectFieldProps,
    type SelectOption,
} from '../../composables/useSelectChoices';

/** With `:use-chips="false"`, the names follow each other as a text. */
type FieldProps = SelectFieldProps & Pick<QSelectProps, 'useChips'>;

/** The other ones go to the `q-select`. */
const props = defineProps<
    SelectChoices & ChoiceRules & /* @vue-ignore */ FieldProps
>();

/** The ids of the chosen rows. One that still loads or is gone stays chosen. */
const model = defineModel<string[]>({
    required: true,
    // A cleared `q-select` gives null.
    set: (ids: string[] | null) => ids ?? [],
});

const { offeredRows, isLoading, notLoadedHint, labelOf, allRules } = useSelectChoices(props, () => model.value, 'common.choicesGone');

/** Quasar gives the id itself when no option has it, or the option that had it before. */
function optionLabel(option: SelectOption | string): string {
    return labelOf(typeof option === 'string' ? option : option.value);
}
</script>
