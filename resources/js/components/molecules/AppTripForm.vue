<template>
    <q-form @submit="onValidSubmit">
        <div class="column gap-4">
            <q-input
                v-model="scheduledDepartureDate"
                v-bind="scheduledDepartureDateProps"
                outlined
                type="date"
                :label="t('tripsList.scheduledDepartureDate')"
                :disable="fieldsDisabled"
            />
            <q-input
                v-model="scheduledDepartureTime"
                v-bind="scheduledDepartureTimeProps"
                outlined
                type="time"
                :label="t('tripsList.scheduledDepartureTime')"
                :disable="fieldsDisabled"
            />
            <AppProductSelectField
                v-model="productId"
                v-bind="productIdProps"
                :program-id="programId"
                :label="t('tripsList.product')"
                :disable="fieldsDisabled"
            />
            <AppTicketSetupFields
                v-model="ticketSetup"
                :program-id="programId"
                :disable="fieldsDisabled"
            />

            <slot
                name="actions"
                :meta="meta"
                :is-submitting="isSubmitting"
                :fields-disabled="fieldsDisabled"
            />
        </div>
    </q-form>
</template>

<script setup lang="ts">
import { useForm } from "vee-validate";
import { computed, watch } from "vue";
import { useI18n } from "vue-i18n";
import { createEmptyTicketSetup, serializeTicketSetup } from "../../models/template-day-slots/template-day-slot-form";
import {
    createTripUpsertFormSchema,
    type TripUpsertFormValues,
} from "../../models/trips/trips.validation";
import { createQuasarFieldBinder } from "../../validation/quasar-vee-fields";
import AppTicketSetupFields from "./AppTicketSetupFields.vue";
import AppProductSelectField from "../organisms/AppProductSelectField.vue";

const props = defineProps<{
    programId: string;
    /**
     * The saved values (create prefill may omit time), or null for empty defaults. A new seed keeps what is
     * typed: give the form a `key` when it can move to another trip.
     */
    seed: Partial<TripUpsertFormValues> | null;
    /** Disables fields (e.g. while a delete dialog action runs). */
    disabled?: boolean;
    submitFn: (values: TripUpsertFormValues) => Promise<void>;
}>();

const { t } = useI18n();

const emptyValues = (): TripUpsertFormValues =>
    ({
        scheduledDepartureDate: "",
        scheduledDepartureTime: "",
        productId: "",
        ticketSetup: createEmptyTicketSetup(),
    }) as unknown as TripUpsertFormValues;

const FIELDS = ["scheduledDepartureDate", "scheduledDepartureTime", "productId", "ticketSetup"] as const;

const tripSchema = createTripUpsertFormSchema(t);
const {
    handleSubmit,
    defineField,
    values,
    meta,
    isSubmitting,
    isFieldDirty,
    isFieldTouched,
    setFieldValue,
    resetForm,
} = useForm<TripUpsertFormValues>({
    validationSchema: tripSchema,
    initialValues: emptyValues(),
});

const quasarField = createQuasarFieldBinder(defineField);

const [scheduledDepartureDate, scheduledDepartureDateProps] = quasarField(
    "scheduledDepartureDate",
);
const [scheduledDepartureTime, scheduledDepartureTimeProps] = quasarField(
    "scheduledDepartureTime",
);
const [productId, productIdProps] = quasarField("productId");
const [ticketSetup] = defineField("ticketSetup");

const fieldsDisabled = computed(
    () => Boolean(props.disabled) || isSubmitting.value,
);

/** What is typed and not saved. A setup is compared as it is saved, or it would stay different once saved. */
function unsavedValues(next: TripUpsertFormValues): Partial<TripUpsertFormValues> {
    return {
        ...(isFieldDirty("scheduledDepartureDate") && {
            scheduledDepartureDate: values.scheduledDepartureDate,
        }),
        ...(isFieldDirty("scheduledDepartureTime") && {
            scheduledDepartureTime: values.scheduledDepartureTime,
        }),
        ...(isFieldDirty("productId") && { productId: values.productId }),
        ...(isFieldDirty("ticketSetup") &&
            serializeTicketSetup(values.ticketSetup) !== serializeTicketSetup(next.ticketSetup) && {
                ticketSetup: values.ticketSetup,
            }),
    };
}

// The seed follows the synced trip: a sync, or a save, replaces only the fields that nobody is changing.
watch(
    () => props.seed,
    (seed) => {
        const next = { ...emptyValues(), ...seed };
        // A copy: the reset writes into the values.
        const unsaved = JSON.parse(JSON.stringify(unsavedValues(next))) as Partial<TripUpsertFormValues>;
        const touched = Object.fromEntries(FIELDS.map((field) => [field, isFieldTouched(field)]));
        resetForm({ values: next, touched }, { force: true });
        for (const field of FIELDS) {
            if (field in unsaved) {
                setFieldValue(field, unsaved[field]);
            }
        }
    },
    { immediate: true },
);

defineExpose({ hasChanges: computed(() => meta.value.dirty), isSaving: isSubmitting });

const onValidSubmit = handleSubmit((values) => props.submitFn(values));
</script>
