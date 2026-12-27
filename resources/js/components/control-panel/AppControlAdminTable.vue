<template>
    <q-table
        ref="table"
        v-model:pagination="pagination"
        flat
        :bordered="!isPhone"
        class="app-control-admin-table"
        :grid="isPhone"
        :rows="rows"
        :columns="columns"
        row-key="id"
        :hide-no-data="!isReady"
        :no-data-label="noDataLabel"
        :table-row-class-fn="rowClass"
        :binary-state-sort="true"
        :rows-per-page-options="rowsPerPageOptions"
        :hide-pagination="rowsPerPageOptions.length === 0"
        v-on="rowName ? { rowClick: onRowClick } : {}"
    >
        <template v-if="hiddenMatches.length > 0 && rowName" #no-data>
            <AppControlHiddenMatches
                :message="noDataLabel"
                :matches="hiddenMatches"
                :row-name="rowName"
                @open="(row) => emit('rowClick', row)"
            />
        </template>

        <template v-if="hasSearch || isPhone" #top>
            <div v-if="hasSearch" role="status" class="sr-only">{{ announcement }}</div>
            <div class="row items-center gap-2 full-width">
                <div v-if="hasSearch" class="col-12 col-sm">
                    <q-input
                        :model-value="searchInput"
                        :dense="!isPhone"
                        outlined
                        clearable
                        :placeholder="searchPlaceholder"
                        :aria-label="searchPlaceholder"
                        @update:model-value="onSearchInput"
                    >
                        <template #prepend>
                            <q-icon name="search" />
                        </template>
                    </q-input>
                </div>
                <div v-if="$slots.filters" class="col-12 col-sm-auto">
                    <slot name="filters" />
                </div>
                <!-- The cards have no column header to sort with. -->
                <div v-if="isPhone" class="col-12 row no-wrap items-center gap-2">
                    <q-select
                        v-model="pagination.sortBy"
                        class="col"
                        outlined
                        emit-value
                        map-options
                        :label="t('common.sortBy')"
                        :options="sortOptions"
                    />
                    <q-btn
                        flat
                        round
                        color="primary"
                        class="min-h-11! min-w-11!"
                        :icon="pagination.descending ? 'arrow_downward' : 'arrow_upward'"
                        :aria-label="t('common.sortDescending')"
                        :aria-pressed="pagination.descending"
                        @click="pagination.descending = !pagination.descending"
                    />
                </div>
            </div>
        </template>

        <template v-for="column in customColumns" :key="column.name" #[`body-cell-${column.name}`]="cell">
            <!-- A click on an action must not open the row too. -->
            <q-td v-if="column.name === ACTIONS_COLUMN" :props="cell" @click.stop>
                <slot :name="`cell-${column.name}`" :row="cell.row" />
            </q-td>
            <q-td v-else-if="rowName && column === columns[0]" :props="cell" @vue:before-unmount="onRowRemoved">
                <button
                    type="button"
                    class="row-open"
                    :data-row-id="cell.row.id"
                    :aria-label="t('common.openNamed', { name: rowName(cell.row) })"
                    @click.stop="emit('rowClick', cell.row)"
                >
                    <slot :name="`cell-${column.name}`" :row="cell.row">{{ cell.value ?? '—' }}</slot>
                </button>
            </q-td>
            <q-td v-else :props="cell">
                <slot :name="`cell-${column.name}`" :row="cell.row" />
            </q-td>
        </template>

        <template #item="card">
            <div class="col-12 pb-3" @vue:before-unmount="onRowRemoved">
                <q-card tag="article" flat bordered class="relative-position" :class="rowClass?.(card.row)">
                    <dl class="grid grid-cols-[2fr_3fr] items-baseline gap-x-3 gap-y-1 m-0 p-3">
                        <template v-for="column in card.cols.filter(isValueColumn)" :key="column.name">
                            <dt class="text-grey-9 wrap-anywhere">{{ column.label }}</dt>
                            <dd class="m-0 wrap-anywhere">
                                <slot :name="`cell-${column.name}`" :row="card.row">{{ column.value ?? '—' }}</slot>
                            </dd>
                        </template>
                    </dl>
                    <div v-if="rowName || $slots[`cell-${ACTIONS_COLUMN}`]" class="card-actions row justify-end gap-2 px-3 pb-3">
                        <slot :name="`cell-${ACTIONS_COLUMN}`" :row="card.row" />
                        <AppOpenRecordButton
                            v-if="rowName"
                            class="card-open"
                            :data-row-id="card.row.id"
                            :name="rowName(card.row)"
                            @click="emit('rowClick', card.row)"
                        />
                    </div>
                </q-card>
            </div>
        </template>
    </q-table>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, useSlots, useTemplateRef, watch, type VNode } from 'vue';
import { useI18n } from 'vue-i18n';
import { useQuasar, type QTableProps } from 'quasar';
import { moveFocusFromRow } from '../../utilities/focus-after-removal';
import type { HiddenMatch } from '../../composables/useControlTableSearch';
import AppOpenRecordButton from '../ui/AppOpenRecordButton.vue';
import AppControlHiddenMatches from './AppControlHiddenMatches.vue';

type TableColumn = NonNullable<QTableProps['columns']>[number];
type TableRow = Record<string, unknown>;

/** This column has no value to show or to sort: only the buttons of its slot. */
const ACTIONS_COLUMN = 'actions';

/** Long enough for a pause in the typing, so that a screen reader does not speak at each letter. */
const ANNOUNCEMENT_DELAY_MS = 1000;

/**
 * A table, and one card per row on a phone. A page fills a cell of the column `x` with the slot `cell-x`, in
 * both. Without a slot, the cell shows the value of the column.
 */
const props = withDefaults(
    defineProps<{
        rows: TableRow[];
        columns: TableColumn[];
        /** Whether the rows are loaded: until then, nobody knows that the table is empty. */
        isReady: boolean;
        noDataLabel?: string;
        /** What the search finds outside the filters, offered when the table is empty. Needs `rowName`. */
        hiddenMatches?: HiddenMatch[];
        /** Without it, there is no search. */
        searchPlaceholder?: string;
        defaultSortColumn?: string;
        rowClass?: (row: TableRow) => string;
        /** Names a row that opens with `rowClick`. Without it, the rows do not open. */
        rowName?: (row: TableRow) => string;
        /** Without it, every row shows at once. */
        rowsPerPageOptions?: number[];
    }>(),
    {
        noDataLabel: '',
        hiddenMatches: () => [],
        searchPlaceholder: '',
        defaultSortColumn: 'departure',
        rowsPerPageOptions: () => [],
    },
);

const emit = defineEmits<{
    rowClick: [row: TableRow];
}>();

const search = defineModel<string>('search', { default: '' });

const { t } = useI18n();
const $q = useQuasar();
const slots = useSlots();

const isPhone = computed(() => $q.screen.lt.sm);
const hasSearch = computed(() => props.searchPlaceholder.length > 0);

const searchInput = ref(search.value);
let searchDebounceTimer: ReturnType<typeof setTimeout> | undefined;

watch(search, (value) => {
    if (value !== searchInput.value) {
        searchInput.value = value;
    }
});

const emptySearchMessage = computed(() =>
    props.isReady && search.value.trim().length > 0 && props.rows.length === 0
        ? [props.noDataLabel, ...props.hiddenMatches.map(hiddenMatchMessage)].join(' ')
        : '',
);
const announcement = ref('');
let announcementTimer: ReturnType<typeof setTimeout> | undefined;

watch(emptySearchMessage, (message) => {
    clearTimeout(announcementTimer);
    if (message === '') {
        announcement.value = '';
        return;
    }
    announcementTimer = setTimeout(() => {
        announcement.value = message;
    }, ANNOUNCEMENT_DELAY_MS);
});

onUnmounted(() => clearTimeout(announcementTimer));

const table = useTemplateRef<{ $el: HTMLElement }>('table');

/** Moves the focus to the button that opens a row, and scrolls to it. */
function focusRow(id: string): void {
    table.value?.$el.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(id)}"]`)?.focus();
}

defineExpose({ focusRow });

const pagination = ref({
    sortBy: props.defaultSortColumn,
    descending: false,
    page: 1,
    rowsPerPage: props.rowsPerPageOptions[0] ?? 0,
});

const sortOptions = computed(() =>
    props.columns
        .filter((column) => column.sortable)
        .map((column) => ({ label: column.label, value: column.name })),
);

/** The first column also holds the button that opens the row, for the keyboard. */
const customColumns = computed(() =>
    props.columns.filter(
        (column, index) =>
            slots[`cell-${column.name}`] != null || (index === 0 && props.rowName != null),
    ),
);

function isValueColumn(column: TableColumn): boolean {
    return column.name !== ACTIONS_COLUMN;
}

function hiddenMatchMessage({ text, onlyRow }: HiddenMatch): string {
    return onlyRow != null && props.rowName != null ? `${text}. ${props.rowName(onlyRow)}` : text;
}

function onRowClick(_event: Event, row: TableRow): void {
    emit('rowClick', row);
}

function onRowRemoved({ el }: VNode): void {
    const element = el as HTMLElement;
    moveFocusFromRow(element.closest('tr') ?? element);
}

function onSearchInput(value: string | number | null): void {
    const next = String(value ?? '');
    searchInput.value = next;

    if (searchDebounceTimer != null) {
        clearTimeout(searchDebounceTimer);
    }

    searchDebounceTimer = setTimeout(() => {
        search.value = next;
    }, 200);
}
</script>

<style scoped>
.app-control-admin-table {
    --frame: white;
}

/* The shadow shows that columns are left to see. A white cover, which scrolls along, hides it at the end. */
.app-control-admin-table :deep(.q-table__middle.scroll) {
    background:
        linear-gradient(to left, var(--frame) 40%, transparent) right / 40px 100% no-repeat local,
        linear-gradient(to left, rgba(0, 0, 0, 0.3), transparent) right / 16px 100% no-repeat scroll;
}

/* Some pages let a long label wrap. */
.app-control-admin-table :deep(th) {
    vertical-align: bottom;
}

/* The first column says which row it is, so it stays in view. */
.app-control-admin-table :deep(:is(th, td):first-child) {
    position: sticky;
    left: 0;
    z-index: 1;
    min-width: 9.5rem;
    max-width: 16rem;
    white-space: normal;
    overflow-wrap: anywhere;
    border-right: 1px solid rgba(0, 0, 0, 0.12);
}

.app-control-admin-table :deep(tr:not([class*='bg-']) > :first-child) {
    background-color: var(--frame);
}

.row-open {
    min-height: 24px;
    text-align: inherit;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
}

.row-open:focus-visible {
    outline: 2px solid var(--q-primary);
    outline-offset: 2px;
}

.app-control-admin-table.q-table--grid :deep(.q-table__top) {
    padding: 0 0 12px;
}

.q-table--grid :deep(.q-table__bottom :is(.q-btn, .q-field__control)) {
    min-width: 44px;
    min-height: 44px;
}

.card-actions :deep(.q-btn) {
    min-height: 44px;
    z-index: 1;
}

/* The whole card opens the row, like a click on a row of the table. The other buttons stay above it. */
.card-actions :deep(.card-open) {
    position: static;
    z-index: auto;
    outline: none !important;
}

.card-actions :deep(.card-open::after) {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 4px;
}

.card-actions :deep(.card-open:focus-visible::after) {
    outline: 2px solid var(--q-primary);
    outline-offset: 2px;
}

.card-actions :deep(.card-open .q-focus-helper) {
    display: none;
}
</style>
