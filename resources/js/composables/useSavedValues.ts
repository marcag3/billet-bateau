import type { FormContext, GenericObject, Path, PathValue } from 'vee-validate';
import { computed, nextTick, shallowRef, watch, type ComputedRef, type Ref, type ShallowRef } from 'vue';
import { isWritingLocally } from '../powersync/writes-in-progress';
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
    /** Whether a field takes no more changes: it then shows what is saved. */
    isLocked?: (field: keyof T) => boolean;
    /** Another row fills the form. */
    onReset?: () => void;
};

type FollowedRow<T> = {
    hasChanges: ComputedRef<boolean>;
    changesOf: <V extends { [K in keyof T]?: unknown }>(values: V) => Partial<V>;
};

/** A number typed as a text, and an empty value, are the same in a field. */
function asShown(value: unknown): string {
    return JSON.stringify(value ?? '', (_key, part: unknown) => (typeof part === 'number' ? String(part) : (part ?? '')));
}

/** What `cleanText()` removes makes no difference once saved. */
function cleaned(value: unknown): unknown {
    return JSON.parse(JSON.stringify(value ?? ''), (_key, part: unknown) =>
        typeof part === 'string' ? cleanText(part) : part,
    );
}

/** The same text for two values that are saved alike. */
export function asSavedText(value: unknown): string {
    return asShown(cleaned(value));
}

/**
 * Whether a form keeps the row that it has: this one may show a change that the device then refuses. The first row of a
 * form and another row do not wait, as nothing is typed in them yet.
 */
function mustWait(row: { id: string } | null, current: { id: string } | null): boolean {
    return isWritingLocally.value && current !== null && (row === null || row.id === current.id);
}

/**
 * The row without the changes that the device has not saved yet. For what a form locks, hides or closes because of its
 * row. A check before a write reads the row itself: it must count a boarding that is not saved yet.
 */
export function useSettledRow<T extends { id: string } | null>(row: () => T): Readonly<Ref<T>> {
    const settled = shallowRef(row()) as ShallowRef<T>;
    watch([row, isWritingLocally] as const, ([next]) => {
        if (!mustWait(next, settled.value)) {
            settled.value = next;
        }
    });

    return settled;
}

/**
 * Follows a synced row from a form: a sync or a save replaces only the fields that nobody is changing. While the form
 * or anything else in this tab saves, it waits: a write that fails is undone in the row, and must not be undone in the
 * form.
 *
 * `hasChanges` is false while there is no row. `changesOf()` keeps what staff changed since the row that the form follows,
 * among the values to save. A form saves nothing else: while it waits, its other fields are older than the row, and
 * would undo what another device or this one just changed.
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
): FollowedRow<T> {
    const base = shallowRef<SavedRow<T> | null>(null);

    function isSame<K extends keyof T>(field: K, one: T[K], other: T[K]): boolean {
        // A field may be a question named « constructor ».
        const convert = (Object.hasOwn(asSaved, field) ? asSaved[field] : undefined) ?? ((value: T[K]): unknown => value);
        return asSavedText(convert(one)) === asSavedText(convert(other));
    }

    /** The form saved since it last followed the row. The writes of the other forms do not count. */
    let isAfterSave = false;

    watch(
        () => {
            const row = saved();
            const fields = Object.keys(row?.values ?? {}) as (keyof T)[];

            return {
                row,
                locked: fields.filter((field) => isLocked(field)),
                isSaving: form.isSaving.value,
                isWriting: isWritingLocally.value,
            };
        },
        ({ row, locked, isSaving }) => {
            isAfterSave ||= isSaving;
            // A row may be missing for a moment while the data reloads.
            if (row === null || isSaving || mustWait(row, base.value)) {
                return;
            }
            const previous = base.value?.id === row.id ? base.value : null;
            const fields = Object.keys(row.values) as (keyof T)[];
            const kept: Partial<T> = {};
            if (previous !== null) {
                for (const field of fields) {
                    if (locked.includes(field)) {
                        continue;
                    }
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
            const isSaved = isAfterSave && Object.keys(kept).length === 0;
            isAfterSave = false;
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

    /** A field that the row does not have yet, such as a new question, is empty there. */
    function isChanged(field: keyof T): boolean {
        const values = base.value?.values;
        return (
            values !== undefined &&
            !isSame(field, form.read(field), (Object.hasOwn(values, field) ? values[field] : null) as T[keyof T])
        );
    }

    const hasChanges = computed(() => (Object.keys(base.value?.values ?? {}) as (keyof T)[]).some(isChanged));

    function changesOf<V extends { [K in keyof T]?: unknown }>(values: V): Partial<V> {
        return Object.fromEntries(Object.entries(values).filter(([field]) => isChanged(field as keyof T))) as Partial<V>;
    }

    return { hasChanges, changesOf };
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
): FollowedRow<T> {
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
