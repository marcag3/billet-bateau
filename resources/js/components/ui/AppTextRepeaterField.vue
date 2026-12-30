<template>
    <section class="column gap-2">
        <div class="text-subtitle2" tabindex="-1" data-focus-anchor>{{ label }}</div>
        <div v-if="hint.length > 0" class="text-caption text-grey-9">
            {{ hint }}
        </div>
        <div
            v-for="(_, index) in rows"
            :key="rowKeys[index]"
            class="column rounded-borders bg-grey-1 p-2 gap-y-2"
        >
            <div class="row items-center gap-2">
                <div class="col text-body2 text-weight-medium">
                    {{ resolveItemLabel(index) }}
                </div>
                <div class="col-auto">
                    <q-btn
                        flat
                        round
                        icon="delete"
                        color="negative"
                        :disable="disabled || !canRemoveRow()"
                        :aria-label="removeLabel"
                        @click="removeRow(index)"
                    />
                </div>
            </div>
            <div>
                <slot
                    name="fields"
                    :index="index"
                    :value="rows[index]"
                    :set-value="(value) => setRowValue(index, value)"
                    :label="resolveItemLabel(index)"
                    :disabled="disabled"
                    :remove-row="() => removeRow(index)"
                    :can-remove="canRemoveRow()"
                />
            </div>
        </div>
        <div>
            <!-- `aria-disabled` and not `disable` when it is full: a disabled button loses the focus of the keyboard. -->
            <q-btn
                flat
                color="primary"
                icon="add"
                no-caps
                :class="{ disabled: isFull }"
                :ripple="!isFull"
                :disable="disabled"
                :aria-disabled="disabled || isFull || undefined"
                :aria-describedby="isFull ? fullMessageId : undefined"
                :label="addLabel"
                @click="addRow"
            />
            <div :id="fullMessageId" role="status" class="text-caption text-grey-9">
                {{ isFull ? fullMessage : "" }}
            </div>
        </div>
    </section>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";

const props = withDefaults(
    defineProps<{
        label: string;
        hint?: string;
        disabled?: boolean;
        itemLabel: (position: number) => string;
        addLabel: string;
        removeLabel: string;
        minItems?: number;
        /** No more rows can be added from this number on: `fullMessage` then says why. */
        maxItems?: number;
        fullMessage?: string;
        newItem?: string;
        createItem?: () => string;
    }>(),
    {
        hint: "",
        disabled: false,
        minItems: 1,
        maxItems: Infinity,
        fullMessage: "",
        newItem: "",
    },
);

const rows = defineModel<string[]>({ required: true });

/** A row keeps its own when another one leaves: by its position, its buttons and the focus would pass to the next row. */
const rowKeys = ref<number[]>([]);
let lastRowKey = 0;

const fullMessageId = useId();
const isFull = computed(() => rows.value.length >= props.maxItems);

defineSlots<{
    fields?(props: {
        index: number;
        value: string;
        setValue: (value: string) => void;
        label: string;
        disabled: boolean;
        removeRow: () => void;
        canRemove: boolean;
    }): unknown;
}>();

watch(
    rows,
    (value) => {
        const nextRows = Array.isArray(value) ? [...value] : [];

        while (nextRows.length < props.minItems) {
            nextRows.push(createNewRow());
        }

        rowKeys.value = nextRows.map((_, index) => rowKeys.value[index] ?? ++lastRowKey);

        if (!areRowsEqual(nextRows, rows.value)) {
            rows.value = nextRows;
        }
    },
    { immediate: true },
);

function resolveItemLabel(index: number): string {
    return props.itemLabel(index + 1);
}

function addRow(): void {
    if (isFull.value) {
        return;
    }

    rows.value = [...rows.value, createNewRow()];
}

function removeRow(index: number): void {
    if (!canRemoveRow()) {
        return;
    }

    rowKeys.value = rowKeys.value.filter((_, rowIndex) => rowIndex !== index);
    rows.value = rows.value.filter((_, rowIndex) => rowIndex !== index);
}

function canRemoveRow(): boolean {
    return rows.value.length > props.minItems;
}

function setRowValue(index: number, value: string): void {
    rows.value = rows.value.map((row, rowIndex) =>
        rowIndex === index ? value : row,
    );
}

function createNewRow(): string {
    if (typeof props.createItem === "function") {
        return props.createItem();
    }

    return props.newItem;
}

function areRowsEqual(left: string[], right: string[]): boolean {
    if (left.length !== right.length) {
        return false;
    }

    return left.every((item, index) => item === right[index]);
}
</script>
