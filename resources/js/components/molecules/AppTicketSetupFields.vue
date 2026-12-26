<template>
    <q-card
        flat
        bordered
        class="p-4"
    >
        <div class="text-subtitle2 mb-2">
            {{ t("templateDaysList.ticketSetup") }}
        </div>

        <q-option-group
            :model-value="modelValue.ticketPolicy"
            :options="ticketPolicyOptions"
            :disable="disable"
            dense
            inline
            @update:model-value="patchModel({ ticketPolicy: $event })"
        />

        <template v-if="modelValue.ticketPolicy === 'custom'">
            <q-select
                :model-value="modelValue.allowedTicketTypeIds"
                outlined
                multiple
                use-chips
                emit-value
                map-options
                :options="allowedTypeOptions"
                :label="t('templateDaysList.allowedTicketTypes')"
                :rules="rules.allowedTicketTypeIds"
                :disable="disable"
                class="mt-4"
                @update:model-value="patchModel({ allowedTicketTypeIds: $event })"
            />

            <q-input
                :model-value="modelValue.minPerBooking"
                outlined
                type="number"
                min="1"
                :label="t('templateDaysList.minPerBooking')"
                :rules="rules.minPerBooking"
                :disable="disable"
                class="mt-2"
                @update:model-value="patchModel({ minPerBooking: toCount($event) })"
            />

            <q-input
                :model-value="modelValue.maxPerBooking"
                outlined
                type="number"
                min="1"
                :label="t('templateDaysList.maxPerBooking')"
                :hint="t('templateDaysList.maxPerBookingHint')"
                :rules="rules.maxPerBooking"
                reactive-rules
                :disable="disable"
                class="mt-2"
                @update:model-value="patchModel({ maxPerBooking: toCount($event) })"
            />

            <q-input
                :model-value="modelValue.constraintNotes"
                outlined
                type="textarea"
                rows="2"
                :label="t('templateDaysList.constraintNotes')"
                :disable="disable"
                class="mt-2"
                @update:model-value="patchModel({ constraintNotes: String($event ?? '') })"
            />
        </template>
    </q-card>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useProgramTicketTypes } from "../../composables/useProgramTicketTypes";
import {
    ticketSetupErrors,
    type TicketSetupFormState,
} from "../../models/template-day-slots/template-day-slot-form";
import { liveQueryRows } from "../../powersync/live-query-casts";
import type { TicketTypeOutput } from "../../powersync/ticket-types.collection";

const props = defineProps<{
    modelValue: TicketSetupFormState;
    programId: string;
    disable?: boolean;
}>();

const emit = defineEmits<{
    /** Only the fields of the ticket setup. */
    "update:modelValue": [value: TicketSetupFormState];
}>();

const { t } = useI18n();

const { data: ticketTypes } = useProgramTicketTypes(() => props.programId);

const ticketPolicyOptions = computed(() => [
    { label: t("templateDaysList.ticketPolicyDefaults"), value: "defaults" as const },
    { label: t("templateDaysList.ticketPolicyCustom"), value: "custom" as const },
]);

/** With the allowed types deleted since: they would otherwise show as an id. */
const allowedTypeOptions = computed(() => {
    const options = liveQueryRows<TicketTypeOutput>(ticketTypes.value).map((type) => ({
        label: String(type.title ?? ""),
        value: String(type.id),
    }));
    const deletedIds = props.modelValue.allowedTicketTypeIds.filter(
        (id) => !options.some(({ value }) => value === id),
    );

    return [...options, ...deletedIds.map((value) => ({ label: t("common.unknownTicketType"), value }))];
});

const rules = computed(() => {
    const form = props.modelValue;
    const rule = <K extends "allowedTicketTypeIds" | "minPerBooking" | "maxPerBooking">(
        field: K,
        toValue: (value: unknown) => TicketSetupFormState[K],
    ) => [
        (value: unknown): true | string => {
            const error = ticketSetupErrors({ ...form, [field]: toValue(value) })[field];

            return error === undefined || t(error);
        },
    ];

    return {
        allowedTicketTypeIds: rule("allowedTicketTypeIds", (value) => value as string[]),
        minPerBooking: rule("minPerBooking", toCount),
        maxPerBooking: rule("maxPerBooking", toCount),
    };
});

function toCount(value: unknown): number | null {
    return value === "" || value == null ? null : Number(value);
}

function patchModel(partial: Partial<TicketSetupFormState>): void {
    const { ticketPolicy, allowedTicketTypeIds, minPerBooking, maxPerBooking, constraintNotes } =
        props.modelValue;

    emit("update:modelValue", {
        ticketPolicy,
        allowedTicketTypeIds,
        minPerBooking,
        maxPerBooking,
        constraintNotes,
        ...partial,
    });
}
</script>
