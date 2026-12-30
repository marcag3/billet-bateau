import type { QSelectProps, ValidationRule } from 'quasar';
import { computed, inject } from 'vue';
import { useI18n } from 'vue-i18n';
import { rowsSoFar } from '../powersync/live-query-casts';
import { failedLists } from '../powersync/failed-lists';
import { formSendingKey } from '../validation/form-sending';

/** The value is a string, like every id: 12 and « 12 » would not match. */
export type SelectOption = {
    label: string;
    value: string;
    disable?: boolean;
    /** Only offered where it is already chosen, with a mark after its label. */
    isRetired?: boolean;
};

/** What a select offers: rows of the program, or choices that are written in the code. */
export type SelectChoices =
    | {
          /** Null until they are loaded. */
          options: SelectOption[] | null;
          /** What to show for a chosen row that is not among them. */
          missingLabel: string;
          /** Named in both, or Vue warns that the other one lacks it. */
          fixedOptions?: undefined;
      }
    | {
          fixedOptions: SelectOption[];
          missingLabel?: string;
          options?: undefined;
      };

/** When a form does not send what is chosen. */
export type ChoiceRules = {
    /**
     * For options that leave out rows that exist: the form says by itself when it refuses one. Otherwise an `AppForm`
     * does not send a chosen row that is gone, as the server would refuse it.
     */
    allowsMissing?: boolean;
    rules?: ValidationRule[];
};

/** The props that `AppSingleSelect` and `AppMultiSelect` leave to the `q-select`: they set the other ones. */
export type SelectFieldProps = Omit<
    QSelectProps,
    | 'modelValue'
    | 'onUpdate:modelValue'
    | 'options'
    | 'optionValue'
    | 'optionLabel'
    | 'displayValue'
    | 'emitValue'
    | 'mapOptions'
    | 'multiple'
    | 'useChips'
    | 'useInput'
    | 'onFilter'
    | 'loading'
    | 'outlined'
    | 'reactiveRules'
>;

/**
 * What `AppSingleSelect` and `AppMultiSelect` show for a chosen value. Quasar shows the value itself when no option has
 * it, or the name that a row had before it was deleted.
 *
 * @param chosenIds The ids of the chosen rows.
 * @param goneMessage The key of what to say when a form refuses one that is gone.
 */
export function useSelectChoices(
    choices: ChoiceRules & { options?: SelectOption[] | null; fixedOptions?: SelectOption[]; missingLabel?: string },
    chosenIds: () => string[],
    goneMessage: string,
) {
    const { t } = useI18n();
    /** Null while they load, and when they could not. */
    const rows = computed(() => choices.fixedOptions ?? choices.options ?? null);
    const offeredRows = computed(() =>
        rowsSoFar(rows.value)
            .filter(({ value, isRetired }) => !isRetired || chosenIds().includes(value))
            .map((row) => (row.isRetired ? { ...row, label: t('retirement.name', { name: row.label }) } : row)),
    );
    /**
     * A field does not know which list its options come from: once any list has failed, none waits. Nobody is misled, as
     * « not loaded » is also true of a list that still loads, and `AppFailedListsNotice` says what to do.
     */
    const isLoading = computed(() => rows.value === null && failedLists.value.size === 0);
    /** For an empty field: a chosen row says it by itself. */
    const notLoadedHint = computed(() =>
        rows.value === null && !isLoading.value && chosenIds().length === 0 ? t('common.notLoaded') : undefined,
    );
    const names = computed(() => rows.value && new Map(offeredRows.value.map(({ value, label }) => [value, label])));

    function labelOf(value: string): string {
        if (names.value === null) {
            return isLoading.value ? '…' : t('common.notLoaded');
        }
        return names.value.get(value) ?? choices.missingLabel ?? '—';
    }

    const isInForm = inject(formSendingKey, null) !== null;

    /**
     * Quasar keeps room for an error under a field with rules: only where a row that is gone can be refused. It stays
     * there while no row is missing, as Quasar never clears the error of a field that has no more rules.
     */
    const allRules = computed((): ValidationRule[] => {
        const formRules = choices.rules ?? [];
        if (!isInForm || choices.allowsMissing || choices.fixedOptions !== undefined) {
            return formRules;
        }
        // Read here, not in the rule: a new list makes `reactive-rules` check the field when its row leaves or comes back.
        const existingIds = rows.value?.map(({ value }) => value);
        const isGone = existingIds !== undefined && chosenIds().some((id) => !existingIds.includes(id));

        return [() => !isGone || t(goneMessage), ...formRules];
    });

    return { offeredRows, isLoading, notLoadedHint, labelOf, allRules };
}
