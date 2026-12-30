import { computed, ref, watch, type Ref } from 'vue';
import { tripDepartureMatchesLocalDateYmd } from '../powersync/control-panel-queries';
import { findHiddenRows } from '../utilities/control-admin-table-filters';
import { filterRowsBySearch } from '../utilities/text-search';
import type { useControlDayDateRoute } from './useControlDayDateRoute';

type ControlTableRow = { id: string; departureAt: string | null };

export type ControlTableFilter<T> = {
    apply: (rows: T[]) => T[];
    /** Changes the filter so that it shows the rows it hides, and returns how to put it back. */
    reveal: () => () => void;
    /** Why these rows are hidden, to read after « 2 réservations trouvées : ». */
    reason: (count: number) => string;
};

/** The departures of the chosen day, unless all dates show. */
export function dayFilter<T extends ControlTableRow>(
    { selectedDateYmd, showAllDates, programTimezone }: ReturnType<typeof useControlDayDateRoute>,
    reason: (count: number) => string,
): ControlTableFilter<T> {
    return {
        apply: (rows) => {
            const ymd = selectedDateYmd.value;
            const timezone = programTimezone.value;
            return showAllDates.value
                ? rows
                : rows.filter((row) => tripDepartureMatchesLocalDateYmd(row.departureAt, ymd, timezone));
        },
        reveal: () => {
            showAllDates.value = true;
            return () => {
                showAllDates.value = false;
            };
        },
        reason,
    };
}

/** A select that keeps the rows of the chosen values, or every row without a choice. */
export function choiceFilter<T>(
    chosen: Ref<string[]>,
    keepChosen: (rows: T[], chosen: string[]) => T[],
    reason: (count: number) => string,
): ControlTableFilter<T> {
    return {
        apply: (rows) => keepChosen(rows, chosen.value),
        reveal: () => {
            const before = chosen.value;
            chosen.value = [];
            return () => {
                // Staff may have made another choice since.
                if (chosen.value.length === 0) {
                    chosen.value = before;
                }
            };
        },
        reason,
    };
}

/** Rows that match the search but that the filters hide, for the table to offer them when it is empty. */
export type HiddenMatch = {
    text: string;
    count: number;
    /** Shows them in the table. */
    reveal: () => void;
    /** The row, when there is only one: it opens without a change of the filters. */
    onlyRow?: Record<string, unknown>;
};

/** Searches the rows of a control table through its filters, and beyond them when nothing is left to show. */
export function useControlTableSearch<T extends ControlTableRow>(options: {
    /** Empty while staff do not search. A page gives its own to read other rows for a search. */
    searchText?: Ref<string>;
    /** Null until they are loaded. */
    rows: Ref<T[] | null>;
    searchableFields: Array<(row: T) => string | null | undefined>;
    /** Also searched as a phone number, whatever its separators. */
    phoneField?: (row: T) => string | null | undefined;
    filters: ControlTableFilter<T>[];
    table: Readonly<Ref<{ focusRow: (id: string) => void } | null>>;
    foundLabel: (count: number, reasons: string) => string;
    emptyLabel: () => string;
    notFoundLabel: () => string;
}) {
    const { rows, searchableFields, phoneField, filters, table } = options;
    const searchText = options.searchText ?? ref('');
    const isSearching = computed(() => searchText.value.trim().length > 0);

    const foundRows = computed(
        () => rows.value && filterRowsBySearch(rows.value, searchText.value, searchableFields, phoneField),
    );
    const tableRows = computed(
        () => foundRows.value && filters.reduce((kept, filter) => filter.apply(kept), foundRows.value),
    );

    const hiddenMatches = computed((): HiddenMatch[] => {
        if (!isSearching.value || foundRows.value === null || tableRows.value?.length !== 0) {
            return [];
        }
        return findHiddenRows(foundRows.value, filters).map((hidden) => {
            const count = hidden.rows.length;
            const reasons = hidden.filters.map((filter) => filter.reason(count)).join(', ');
            return {
                text: options.foundLabel(count, reasons),
                count,
                reveal: () => reveal(hidden.filters),
                ...(count === 1 && { onlyRow: hidden.rows[0] }),
            };
        });
    });

    const noDataLabel = computed(() =>
        isSearching.value && foundRows.value?.length === 0 ? options.notFoundLabel() : options.emptyLabel(),
    );

    let putBack: Array<() => void> = [];
    let isRevealing = false;

    function reveal(hidingFilters: ControlTableFilter<T>[]): void {
        isRevealing = true;
        putBack.push(...hidingFilters.map((filter) => filter.reveal()));
    }

    /** The button that had the focus is gone with the empty table. A day changes with the URL, so later. */
    watch(
        tableRows,
        (shown) => {
            const row = shown && nearestDeparture(shown);
            if (isRevealing && row != null) {
                isRevealing = false;
                table.value?.focusRow(row.id);
            }
        },
        { flush: 'post' },
    );

    /** The filters changed for this search only. */
    watch(isSearching, (searching) => {
        if (!searching) {
            isRevealing = false;
            putBack.reverse().forEach((restore) => restore());
            putBack = [];
        }
    });

    return { searchText, tableRows, hiddenMatches, noDataLabel };
}

/** The next departure, else the last one. */
function nearestDeparture<T extends ControlTableRow>(rows: T[]): T | undefined {
    const now = Date.now();
    const time = (row: T): number => Date.parse(row.departureAt ?? '') || 0;
    const byTime = [...rows].sort((a, b) => time(a) - time(b));

    return byTime.find((row) => time(row) >= now) ?? byTime.at(-1);
}
