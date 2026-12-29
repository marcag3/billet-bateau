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
import type { QSelect, ValidationRule } from 'quasar';
import { computed, inject, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useSelectChoices, type SelectChoices, type SelectFieldProps } from '../../composables/useSelectChoices';
import { rowsSoFar } from '../../powersync/live-query-casts';
import { filterRowsBySearch } from '../../utilities/text-search';
import { formSendingKey } from '../../validation/form-sending';

/** The other ones go to the `q-select`. */
const props = defineProps<
    SelectChoices & {
        /** Whether people can type a part of the label to find it. */
        filterable?: boolean;
        /**
         * For options that leave out rows that exist: the form says by itself when it refuses one. Otherwise an
         * `AppForm` does not send a chosen row that is gone, as the server would refuse it.
         */
        allowsMissing?: boolean;
        rules?: ValidationRule[];
    } & /* @vue-ignore */ SelectFieldProps
>();

/** The id of the chosen row. One that still loads or is gone stays chosen. */
const model = defineModel<string | null>({ required: true });

const { t } = useI18n();
const { rows, isLoading, labelOf, isMissing } = useSelectChoices(props);

const isInForm = inject(formSendingKey, null) !== null;

/**
 * Quasar keeps room for an error under a field with rules: only where a row that is gone can be refused. It stays there
 * while no row is missing, as Quasar never clears the error of a field that has no more rules.
 */
const allRules = computed((): ValidationRule[] => {
    const formRules = props.rules ?? [];
    if (!isInForm || props.allowsMissing || props.fixedOptions !== undefined) {
        return formRules;
    }
    // Read here, not in the rule: a new list makes `reactive-rules` check the field when its row leaves or comes back.
    const isGone = Boolean(model.value) && isMissing(model.value!);

    return [() => !isGone || t('common.choiceGone'), ...formRules];
});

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
