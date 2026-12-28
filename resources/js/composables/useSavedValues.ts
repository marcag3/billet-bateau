import type { FormContext, GenericObject, Path, PathValue } from 'vee-validate';
import { computed, nextTick, shallowRef, watch, type ComputedRef, type Ref } from 'vue';
import { cleanText } from '../utilities/clean-text';

/** A saved row, as its form edits it. */
export type SavedRow<T> = {
    /** Which row it is: the values of another one replace everything. */
    id: string;
    values: T;
};

export type SavedValuesOptions<T> = {
    /** How a value is saved, for a field where two values can be saved alike: another order, another format. */
    asSaved?: { [K in keyof T]?: (value: T[K]) => unknown };
    /** Whether the row takes no more changes: every field then shows what is saved. */
    isLocked?: () => boolean;
    /** Another row fills the form. */
    onReset?: () => void;
};

/** A number typed as a text, and an empty value, are the same in a field. */
function asShown(value: unknown): string {
    return JSON.stringify(value ?? '', (_key, part: unknown) =>
        part === null ? '' : typeof part === 'number' ? String(part) : part,
    );
}

/** What `cleanText()` removes makes no difference once saved. */
function cleaned(value: unknown): unknown {
    return JSON.parse(JSON.stringify(value ?? ''), (_key, part: unknown) =>
        typeof part === 'string' ? cleanText(part) : part,
    );
}

/**
 * Follows a synced row from a form: a sync or a save replaces only the fields that nobody is changing. While the form
 * saves, it waits: a write that fails is undone in the row, and must not be undone in the form.
 *
 * `hasChanges` is false while there is no row.
 */
export function useFollowedRow<T extends object>(
    saved: () => SavedRow<T> | null,
    form: {
        read: (field: keyof T) => T[keyof T];
        /**
         * @param kept What is typed and not saved.
         * @param unchanged The fields that still show the same value: their errors are kept, to be checked again. None
         * for another row.
         * @param isSaved Whether the form just saved all that was typed.
         */
        write: (values: T, kept: Partial<T>, unchanged: (keyof T)[], isSaved: boolean) => void;
        isSaving: Readonly<Ref<boolean>>;
    },
    { asSaved = {}, isLocked = () => false, onReset }: SavedValuesOptions<T> = {},
): { hasChanges: ComputedRef<boolean> } {
    const base = shallowRef<SavedRow<T> | null>(null);

    function isSame<K extends keyof T>(field: K, one: T[K], other: T[K]): boolean {
        // A field may be a question named « constructor ».
        const convert = (Object.hasOwn(asSaved, field) ? asSaved[field] : undefined) ?? ((value: T[K]): unknown => value);
        return asShown(cleaned(convert(one))) === asShown(cleaned(convert(other)));
    }

    watch(
        [saved, form.isSaving] as const,
        ([row, isSaving], [, wasSaving]) => {
            // A row may be missing for a moment while the data reloads.
            if (row === null || isSaving) {
                return;
            }
            const previous = base.value?.id === row.id ? base.value : null;
            const fields = Object.keys(row.values) as (keyof T)[];
            const kept: Partial<T> = {};
            if (previous !== null && !isLocked()) {
                for (const field of fields) {
                    const current = form.read(field);
                    // A field that the row did not have, such as a new question, holds nothing that was typed.
                    if (
                        Object.hasOwn(previous.values, field) &&
                        !isSame(field, current, previous.values[field]) &&
                        !isSame(field, current, row.values[field])
                    ) {
                        kept[field] = current;
                    }
                }
            }
            base.value = row;
            // Nothing to write, as after a save that was refused before it started.
            const isUpToDate =
                previous !== null &&
                fields.every(
                    (field) =>
                        asShown(previous.values[field]) === asShown(row.values[field]) &&
                        (Object.hasOwn(kept, field) || isSame(field, form.read(field), row.values[field])),
                );
            const isSaved = wasSaving === true && Object.keys(kept).length === 0;
            if (isUpToDate && !isSaved) {
                return;
            }
            const unchanged = fields.filter(
                (field) =>
                    previous !== null &&
                    (Object.hasOwn(kept, field) || asShown(form.read(field)) === asShown(row.values[field])),
            );
            form.write(row.values, kept, unchanged, isSaved);
            if (previous === null) {
                onReset?.();
            }
        },
        { immediate: true },
    );

    const hasChanges = computed(() => {
        const values = base.value?.values;
        return (
            values !== undefined &&
            (Object.keys(values) as (keyof T)[]).some((field) => !isSame(field, form.read(field), values[field]))
        );
    });

    return { hasChanges };
}

/**
 * Fills a vee-validate form with a saved row, and follows it. Call it once the fields are defined.
 *
 * `hasChanges` says whether saving would change the row. `meta.dirty` compares the values as the fields give them, and
 * takes the same ones in another order for a change.
 */
export function useSavedValues<T extends GenericObject>(
    form: Pick<FormContext<T>, 'values' | 'errors' | 'resetForm' | 'setFieldValue' | 'isFieldTouched' | 'validateField' | 'isSubmitting'>,
    saved: () => SavedRow<T> | null,
    options: SavedValuesOptions<T> = {},
): { hasChanges: ComputedRef<boolean> } {
    return useFollowedRow<T>(
        saved,
        {
            read: (field) => form.values[field],
            write: (values, kept, unchanged, isSaved) => {
                // A copy: the reset writes into the values that the form holds.
                const typed = JSON.parse(JSON.stringify(kept)) as Partial<T>;
                // The whole form is reset, as `resetField('address')` does not reach the fields that it holds, such as
                // « address.city ». The errors of these go with « address ».
                const errors = Object.entries(form.errors.value).filter(([path]) => unchanged.includes(path.split(/[.[]/)[0]));
                const isTouched = (path: string): [string, boolean] => [path, form.isFieldTouched(path as Path<T>)];
                // The submit touched every field: once saved, an error waits again for the focus to leave its field.
                const isUntouched = isSaved && errors.length === 0;
                const touched = isUntouched ? [] : [...unchanged.map(String), ...errors.map(([path]) => path)].map(isTouched);
                form.resetForm(
                    {
                        values: values as never,
                        errors: Object.fromEntries(errors) as never,
                        touched: Object.fromEntries(touched) as never,
                    },
                    { force: true },
                );
                for (const [field, value] of Object.entries(typed)) {
                    form.setFieldValue(field as Path<T>, value as PathValue<T, Path<T>>);
                }
                // An error may depend on another field, which changed. After the check that the reset starts at the next tick.
                void nextTick(() => errors.forEach(([path]) => void form.validateField(path as Path<T>)));
            },
            isSaving: form.isSubmitting,
        },
        options,
    );
}
