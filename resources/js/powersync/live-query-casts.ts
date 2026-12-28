/**
 * TanStack DB 0.6+ live-query rows include virtual props ($synced, $origin, …).
 * Use at boundaries when passing query results into app/domain types. `null` stays `null`: not loaded is not empty.
 */
export function liveQueryRows<T>(rows: readonly unknown[]): T[];
export function liveQueryRows<T>(rows: readonly unknown[] | null): T[] | null;
export function liveQueryRows<T>(rows: readonly unknown[] | null): T[] | null {
    return rows as T[] | null;
}

/**
 * The rows, or none while they load. Only where nobody takes a missing row for an answer: the page waits elsewhere for
 * these rows, or it shows a neutral text in place of a name. Never to count, to say that there is none, to choose a
 * default or to skip a question.
 */
export function rowsSoFar<T>(rows: readonly T[] | null): T[] {
    return (rows ?? []) as T[];
}

export function liveQueryRow<T>(row: unknown): T | undefined {
    if (row == null) {
        return undefined;
    }

    return row as unknown as T;
}

/** Unwrap a TanStack DB ref proxy in query builder callbacks (0.6.9+). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- The columns of a generic collection have no type
export function queryRef<T extends Record<string, unknown> = Record<string, any>>(row: unknown): T {
    return row as T;
}
