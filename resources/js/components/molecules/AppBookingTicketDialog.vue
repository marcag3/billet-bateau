<template>
    <!-- Every way to close it goes through `onOpenUpdate`, which may keep it open. -->
    <q-dialog :model-value="open" no-route-dismiss aria-labelledby="booking-ticket-title" @update:model-value="onOpenUpdate">
        <q-card class="full-width" style="max-width: 480px">
            <q-card-section class="pb-0!">
                <h2 id="booking-ticket-title" class="text-h6 m-0">{{ title }}</h2>
            </q-card-section>
            <AppForm :has-changes="hasChanges" :is-saving="submitting" @submit="onSubmit">
                <!-- Quasar keeps room for an error under each field, so a small gap is enough. -->
                <q-card-section class="column gap-1">
                    <AppSingleSelect
                        v-model="ticketTypeId"
                        v-bind="ticketTypeIdProps"
                        :options="ticketTypeOptions"
                        :missing-label="t('programsControl.ticketTypeNotFound')"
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
                    <AppSubmitButton no-caps class="min-h-11!" :label="submitLabel" :loading="submitting" />
                </q-card-actions>
            </AppForm>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { useForm } from 'vee-validate';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { SelectOption } from '../../composables/useSelectChoices';
import { useSavedValues } from '../../composables/useSavedValues';
import { useUnsavedChanges } from '../../composables/useUnsavedChanges';
import { createBookingTicketRowSchema, type BookingTicketRowValues } from '../../models/bookings/bookings.validation';
import type { FormChanges } from '../../utilities/form-changes';
import { createQuasarFieldBinder } from '../../validation/quasar-vee-fields';
import AppCountrySelect from './AppCountrySelect.vue';
import AppSingleSelect from './AppSingleSelect.vue';
import AppForm from '../ui/AppForm.vue';
import AppSubmitButton from '../ui/AppSubmitButton.vue';

const props = defineProps<{
    open: boolean;
    title: string;
    submitLabel: string;
    submitting: boolean;
    /** Those of the ticket as it is now, or the first ones of a new one. */
    initialValues: BookingTicketRowValues;
    /** Null while they load. */
    ticketTypeOptions: SelectOption[] | null;
}>();

defineSlots<{
    /** About the chosen type, empty until there is one. */
    notice?: (props: { ticketTypeId: string }) => unknown;
}>();

const emit = defineEmits<{
    'update:open': [value: boolean];
    /** `changes` is for a saved ticket, which may have changed since. */
    submit: [values: BookingTicketRowValues, changes: FormChanges<BookingTicketRowValues>];
}>();

const { t } = useI18n();

const form = useForm<BookingTicketRowValues>({
    validationSchema: computed(() => createBookingTicketRowSchema(t)),
    initialValues: props.initialValues,
});

const { handleSubmit, defineField } = form;

const quasarField = createQuasarFieldBinder(defineField);
const [ticketTypeId, ticketTypeIdProps] = quasarField('ticketTypeId');
const [name, nameProps] = quasarField('name');
const [email, emailProps] = quasarField('email');
const [country, countryProps] = quasarField('country');

/** Each time the dialog opens, it forgets what was given up. */
const openingCount = ref(0);
watch(
    () => props.open,
    (isOpen) => {
        openingCount.value += isOpen ? 1 : 0;
    },
);

const { hasChanges, changesOf } = useSavedValues(form, () => ({
    id: String(openingCount.value),
    values: props.initialValues,
}));

const { confirmDiscard } = useUnsavedChanges(() => t('unsavedChanges.ticket'), { isOpen: () => props.open });

async function onOpenUpdate(isOpen: boolean): Promise<void> {
    if (isOpen || (await confirmDiscard())) {
        emit('update:open', isOpen);
    }
}

const onSubmit = handleSubmit((ticket) => emit('submit', ticket, changesOf(ticket)));
</script>
