<template>
    <!-- Every way to close it goes through `onOpenUpdate`, which may keep it open. -->
    <q-dialog :model-value="open" no-route-dismiss aria-labelledby="booking-ticket-title" @update:model-value="onOpenUpdate">
        <q-card class="full-width" style="max-width: 480px">
            <q-card-section class="pb-0!">
                <h2 id="booking-ticket-title" class="text-h6 m-0">{{ title }}</h2>
            </q-card-section>
            <q-form ref="formRef" @submit="onSubmit">
                <!-- Quasar keeps room for an error under each field, so a small gap is enough. -->
                <q-card-section class="column no-wrap gap-1">
                    <q-select
                        v-model="ticketTypeId"
                        v-bind="ticketTypeIdProps"
                        outlined
                        emit-value
                        map-options
                        :options="ticketTypeOptions ?? []"
                        :loading="ticketTypeOptions === null"
                        :display-value="ticketTypeOptions === null ? '' : undefined"
                        :label="t('programsControl.ticketType')"
                    />
                    <slot name="notice" :ticket-type-id="ticketTypeId" />
                    <q-input
                        v-model="name"
                        v-bind="{ ...nameProps, autocapitalize: 'words' }"
                        outlined
                        autocomplete="off"
                        :label="t('programsControl.passengerName')"
                    />
                    <q-input
                        v-model="email"
                        v-bind="emailProps"
                        outlined
                        type="email"
                        autocomplete="off"
                        :label="t('programsControlAdmin.ticketEmailOptional')"
                    />
                    <AppCountrySelect
                        v-model="country"
                        v-bind="countryProps"
                        :label="t('publicBooking.country')"
                    />
                </q-card-section>
                <q-card-actions align="right" class="gap-y-2">
                    <q-btn v-close-popup flat no-caps class="min-h-11!" :label="t('common.cancel')" />
                    <q-btn color="primary" no-caps type="submit" class="min-h-11!" :label="submitLabel" :loading="submitting" />
                </q-card-actions>
            </q-form>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import type { QForm } from 'quasar';
import { useForm } from 'vee-validate';
import { computed, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useUnsavedChanges } from '../../composables/useUnsavedChanges';
import { createBookingTicketRowSchema, type BookingTicketRowValues } from '../../models/bookings/bookings.validation';
import { focusFirstInvalidField } from '../../validation/focus-first-invalid-field';
import { createQuasarFieldBinder } from '../../validation/quasar-vee-fields';
import AppCountrySelect from './AppCountrySelect.vue';

const props = defineProps<{
    open: boolean;
    title: string;
    submitLabel: string;
    submitting: boolean;
    /** Read when the dialog opens. */
    initialValues: BookingTicketRowValues;
    /** Null while they load. */
    ticketTypeOptions: { value: string; label: string }[] | null;
}>();

defineSlots<{
    /** About the chosen type, empty until there is one. */
    notice?: (props: { ticketTypeId: string }) => unknown;
}>();

const emit = defineEmits<{
    'update:open': [value: boolean];
    submit: [values: BookingTicketRowValues];
}>();

const { t } = useI18n();

const formRef = useTemplateRef<QForm>('formRef');

const { handleSubmit, defineField, resetForm, values } = useForm<BookingTicketRowValues>({
    validationSchema: createBookingTicketRowSchema(t),
    initialValues: props.initialValues,
});

const quasarField = createQuasarFieldBinder(defineField);
const [ticketTypeId, ticketTypeIdProps] = quasarField('ticketTypeId');
const [name, nameProps] = quasarField('name');
const [email, emailProps] = quasarField('email');
const [country, countryProps] = quasarField('country');

const hasChanges = computed(() =>
    (Object.keys(props.initialValues) as (keyof BookingTicketRowValues)[]).some(
        (field) => (values[field] ?? '').trim() !== (props.initialValues[field] ?? '').trim(),
    ),
);

const { confirmDiscard } = useUnsavedChanges(() =>
    props.open && hasChanges.value ? [t('unsavedChanges.ticket')] : [],
);

watch(
    () => props.open,
    (isOpen) => {
        if (isOpen) {
            // Only when it opens: `initialValues` is not watched.
            // eslint-disable-next-line no-restricted-syntax
            resetForm({ values: { ...props.initialValues } });
        }
    },
);

async function onOpenUpdate(isOpen: boolean): Promise<void> {
    if (isOpen || (await confirmDiscard())) {
        emit('update:open', isOpen);
    }
}

const onSubmit = handleSubmit(
    (ticket) => emit('submit', ticket),
    () => focusFirstInvalidField(formRef.value),
);
</script>
