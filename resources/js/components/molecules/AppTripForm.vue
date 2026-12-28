<template>
    <AppForm @submit="submit" @refused="showErrors">
        <div class="column no-wrap gap-4">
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
                :hint="endHint"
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
                :saved="seed?.ticketSetup"
                :program-id="programId"
                :disable="fieldsDisabled"
            />

            <slot
                name="actions"
                :is-submitting="isSubmitting"
            />
        </div>
    </AppForm>
</template>

<script setup lang="ts">
import { useForm } from "vee-validate";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { createEmptyTicketSetup, serializeTicketSetup } from "../../models/template-day-slots/template-day-slot-form";
import {
    createTripUpsertFormSchema,
    type TripUpsertFormValues,
} from "../../models/trips/trips.validation";
import { useLaterDayEndHint } from "../../composables/useLaterDayEndHint";
import { useProgram } from "../../composables/useProgram";
import { useSavedValues } from "../../composables/useSavedValues";
import { resolveProgramTimezone } from "../../utilities/program-timezone-datetime";
import { createQuasarFieldBinder } from "../../validation/quasar-vee-fields";
import AppTicketSetupFields from "./AppTicketSetupFields.vue";
import AppProductSelectField from "../organisms/AppProductSelectField.vue";
import AppForm from "../ui/AppForm.vue";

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

const tripSchema = createTripUpsertFormSchema(t, () => props.seed?.ticketSetup);
const form = useForm<TripUpsertFormValues>({
    validationSchema: tripSchema,
    initialValues: emptyValues(),
});
const { handleSubmit, defineField, meta, isSubmitting, setTouched, validate } = form;

const quasarField = createQuasarFieldBinder(defineField);

const [scheduledDepartureDate, scheduledDepartureDateProps] = quasarField(
    "scheduledDepartureDate",
);
const [scheduledDepartureTime, scheduledDepartureTimeProps] = quasarField(
    "scheduledDepartureTime",
);
const [productId, productIdProps] = quasarField("productId");
const [ticketSetup] = defineField("ticketSetup");

const program = useProgram(() => props.programId);
const endHint = useLaterDayEndHint(
    () => props.programId,
    () => ({
        date: scheduledDepartureDate.value,
        time: scheduledDepartureTime.value,
        timezone: resolveProgramTimezone(program.value?.timezone),
        productId: productId.value,
    }),
);

const fieldsDisabled = computed(
    () => Boolean(props.disabled) || isSubmitting.value,
);

useSavedValues(form, () => ({ id: "", values: { ...emptyValues(), ...props.seed } }), {
    asSaved: { ticketSetup: serializeTicketSetup },
});

defineExpose({ hasChanges: computed(() => meta.value.dirty), isSaving: isSubmitting });

const submit = handleSubmit((values) => props.submitFn(values));

/**
 * Quasar checks the rules of the ticket setup first, and submits nothing when one fails. Submitting anyway would
 * disable the fields, and Quasar then forgets the errors of these rules.
 */
async function showErrors(): Promise<void> {
    setTouched(true);
    await validate();
}
</script>
