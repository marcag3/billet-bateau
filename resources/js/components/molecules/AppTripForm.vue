<template>
    <q-form ref="formRef" greedy no-error-focus @submit="onSubmit" @validation-error="showErrors">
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
                :saved="seed?.ticketSetup"
                :program-id="programId"
                :disable="fieldsDisabled"
            />

            <slot
                name="actions"
                :is-submitting="isSubmitting"
            />
        </div>
    </q-form>
</template>

<script setup lang="ts">
import { useForm } from "vee-validate";
import type { QForm } from "quasar";
import { computed, nextTick, useTemplateRef } from "vue";
import { useI18n } from "vue-i18n";
import { createEmptyTicketSetup, serializeTicketSetup } from "../../models/template-day-slots/template-day-slot-form";
import {
    createTripUpsertFormSchema,
    type TripUpsertFormValues,
} from "../../models/trips/trips.validation";
import { useSavedValues } from "../../composables/useSavedValues";
import { focusFirstInvalidField } from "../../validation/focus-first-invalid-field";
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

const formRef = useTemplateRef<QForm>("formRef");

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
    await focusFirstInvalidField(formRef.value);
}

async function onSubmit(event?: Event): Promise<void> {
    const focused = document.activeElement;
    await submit(event);
    await nextTick();
    // Disabled while the form saves, it could not take the focus back from a confirmation.
    if (document.activeElement === document.body && focused instanceof HTMLElement) {
        focused.focus();
    }
    await focusFirstInvalidField(formRef.value);
}
</script>
