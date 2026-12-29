import type { QSelectProps } from 'quasar';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { failedLists } from '../powersync/failed-lists';

/** The value is a string, like every id: 12 and « 12 » would not match. */
export type SelectOption = { label: string; value: string; disable?: boolean };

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
 */
export function useSelectChoices(choices: { options?: SelectOption[] | null; fixedOptions?: SelectOption[]; missingLabel?: string }) {
    const { t } = useI18n();
    /** Null while they load, and when they could not. */
    const rows = computed(() => choices.fixedOptions ?? choices.options ?? null);
    /**
     * A field does not know which list its options come from: once any list has failed, none waits. Nobody is misled, as
     * « not loaded » is also true of a list that still loads, and `AppFailedListsNotice` says what to do.
     */
    const isLoading = computed(() => rows.value === null && failedLists.value.size === 0);
    const names = computed(() => rows.value && new Map(rows.value.map(({ value, label }) => [value, label])));

    function labelOf(value: string): string {
        if (names.value === null) {
            return isLoading.value ? '…' : t('common.notLoaded');
        }
        return names.value.get(value) ?? choices.missingLabel ?? '—';
    }

    /** Whether the rows are loaded, and none has this value. */
    function isMissing(value: string): boolean {
        return choices.fixedOptions === undefined && names.value !== null && !names.value.has(value);
    }

    return { rows, isLoading, labelOf, isMissing };
}
