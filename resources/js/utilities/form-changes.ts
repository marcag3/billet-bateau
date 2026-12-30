declare const isChanged: unique symbol;

/**
 * What staff changed in a form, among its values. Only `changesOf()` of `useSavedValues()` or `useFollowedRow()` gives
 * it: the other values may be older than the row.
 */
export type FormChanges<V> = Partial<V> & { readonly [isChanged]: true };

/**
 * Writes on a row what its form changed, and nothing else: another device may have changed the rest since.
 *
 * @param columns The columns of each field of the form. TypeScript asks for all of them.
 */
export function applyChanges<V extends object, Draft extends object>(
    draft: Draft,
    changes: FormChanges<V>,
    columns: { [K in keyof V]-?: (value: V[K]) => Partial<Draft> },
): void {
    for (const [field, value] of Object.entries(changes)) {
        Object.assign(draft, columns[field as keyof V](value as V[keyof V]));
    }
}
