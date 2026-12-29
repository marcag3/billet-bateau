<template>
    <!-- eslint-disable-next-line vue/no-restricted-syntax -- With `AppMultiSelect`, the only ones that give a label to a missing row. -->
    <q-select
        ref="selectRef"
        v-model="model"
        :options="shownOptions"
        :loading="isLoading"
        :display-value="model ? labelOf(model) : ''"
        :use-input="filterable"
        :rules="allRules"
        reactive-rules
        input-debounce="0"
        outlined
        emit-value
        map-options
        v-on="filterable ? { filter: onFilter } : {}"
    >
        <template v-if="$slots.after" #after>
            <slot name="after" />
        </template>
    </q-select>
</template>

<script setup lang="ts">
import type { QSelect } from 'quasar';
import { computed, ref, useTemplateRef } from 'vue';
import { useSelectChoices, type ChoiceRules, type SelectChoices, type SelectFieldProps } from '../../composables/useSelectChoices';
import { rowsSoFar } from '../../powersync/live-query-casts';
import { filterRowsBySearch } from '../../utilities/text-search';

/** The other ones go to the `q-select`. */
const props = defineProps<
    SelectChoices &
        ChoiceRules & {
            /** Whether people can type a part of the label to find it. */
            filterable?: boolean;
        } & /* @vue-ignore */ SelectFieldProps
>();

/** The id of the chosen row. One that still loads or is gone stays chosen. */
const model = defineModel<string | null>({ required: true });

const { rows, isLoading, labelOf, allRules } = useSelectChoices(
    props,
    () => (model.value ? [model.value] : []),
    'common.choiceGone',
);

const searchText = ref('');
const shownOptions = computed(() => filterRowsBySearch(rowsSoFar(rows.value), searchText.value, [({ label }) => label]));

function onFilter(typed: string, update: (change: () => void) => void): void {
    update(() => {
        searchText.value = typed;
    });
}

const selectRef = useTemplateRef<QSelect>('selectRef');
defineExpose({ focus: () => selectRef.value?.focus() });
</script>
