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
                :loading="ticketTypes === null"
                :label="t('templateDaysList.allowedTicketTypes')"
                :rules="rules.allowedTicketTypeIds"
                :disable="disable"
                class="mt-4"
                @update:model-value="patchModel({ allowedTicketTypeIds: $event })"
            />

            <AppWholeNumberField
                :model-value="modelValue.minPerBooking"
                outlined
                :label="t('templateDaysList.minPerBooking')"
                :rules="rules.minPerBooking"
                :disable="disable"
                class="mt-2"
                @update:model-value="patchModel({ minPerBooking: $event })"
            />

            <AppWholeNumberField
                :model-value="modelValue.maxPerBooking"
                outlined
                :label="t('templateDaysList.maxPerBooking')"
                :hint="t('templateDaysList.maxPerBookingHint')"
                :rules="rules.maxPerBooking"
                reactive-rules
                :disable="disable"
                class="mt-2"
                @update:model-value="patchModel({ maxPerBooking: $event })"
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
import AppWholeNumberField from "../ui/AppWholeNumberField.vue";

const props = defineProps<{
    modelValue: TicketSetupFormState;
    /** What the slot or the trip already has. */
    saved?: TicketSetupFormState | null;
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

/** With the allowed types deleted since, or not loaded yet: they would otherwise show as an id. */
const allowedTypeOptions = computed(() => {
    const types = liveQueryRows<TicketTypeOutput>(ticketTypes.value);
    if (types === null) {
        return props.modelValue.allowedTicketTypeIds.map((value) => ({ label: "…", value }));
    }
    const options = types.map((type) => ({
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
    const rule = (field: "allowedTicketTypeIds" | "minPerBooking" | "maxPerBooking") => [
        (value: unknown): true | string => {
            return ticketSetupErrors({ ...form, [field]: value }, t, props.saved)[field] ?? true;
        },
    ];

    return {
        allowedTicketTypeIds: rule("allowedTicketTypeIds"),
        minPerBooking: rule("minPerBooking"),
        maxPerBooking: rule("maxPerBooking"),
    };
});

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
