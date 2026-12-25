export type SearchableRow = Record<string, unknown>;

/** Staff type « helene » for « Hélène ». */
function foldForSearch(text: string): string {
    return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function filterRowsBySearch<T extends SearchableRow>(
    rows: T[],
    searchText: string,
    searchableFields: Array<(row: T) => string | null | undefined>,
): T[] {
    const needle = foldForSearch(searchText.trim());
    if (needle.length === 0) {
        return rows;
    }

    return rows.filter((row) =>
        searchableFields.some((field) =>
            foldForSearch(String(field(row) ?? '')).includes(needle),
        ),
    );
}

export function filterRowsByVoyageStatus<T extends { status?: string | null }>(
    rows: T[],
    selectedStatuses: string[] | null | undefined,
): T[] {
    if (selectedStatuses == null || selectedStatuses.length === 0) {
        return rows;
    }

    const allowed = new Set(selectedStatuses.map((status) => status.trim()).filter(Boolean));

    return rows.filter((row) => allowed.has(String(row.status ?? '').trim()));
}

export const CHECK_IN_FILTER_VALUES = ['checked_in', 'not_checked_in'] as const;

export type CheckInFilterValue = (typeof CHECK_IN_FILTER_VALUES)[number];

export function filterRowsByCheckIn<T extends { isCheckedIn?: boolean }>(
    rows: T[],
    selectedCheckInStates: string[] | null | undefined,
): T[] {
    if (selectedCheckInStates == null || selectedCheckInStates.length === 0) {
        return rows;
    }

    const allowed = new Set(
        selectedCheckInStates.map((state) => state.trim()).filter(Boolean),
    );

    return rows.filter((row) => {
        const state: CheckInFilterValue = row.isCheckedIn === true ? 'checked_in' : 'not_checked_in';

        return allowed.has(state);
    });
}

/**
 * Groups the rows by the filters that hide them, and keeps the groups that the fewest filters hide. Changing
 * the filters of a group shows its rows and no other, as long as no row passes every filter.
 */
export function findHiddenRows<T, F extends { apply: (rows: T[]) => T[] }>(
    rows: T[],
    filters: F[],
): Array<{ filters: F[]; rows: T[] }> {
    const keptRows = filters.map((filter) => new Set(filter.apply(rows)));
    const groups = new Map<string, { filters: F[]; rows: T[] }>();

    for (const row of rows) {
        const hiding = filters.filter((_filter, index) => !keptRows[index]!.has(row));
        const key = hiding.map((filter) => filters.indexOf(filter)).join();
        const group = groups.get(key) ?? { filters: hiding, rows: [] };
        group.rows.push(row);
        groups.set(key, group);
    }

    const hidden = [...groups.values()].filter((group) => group.filters.length > 0);
    const fewest = Math.min(...hidden.map((group) => group.filters.length));

    return hidden
        .filter((group) => group.filters.length === fewest)
        .sort((a, b) => filters.indexOf(a.filters[0]!) - filters.indexOf(b.filters[0]!));
}
