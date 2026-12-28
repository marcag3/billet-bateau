<template>
    <div ref="rootRef" class="w-full">
        <q-banner v-if="showNotFound" class="bg-warning text-dark" rounded>
            {{ t('programsControlAdmin.bookingNotFound') }}
        </q-banner>

        <div v-else-if="currentBooking && isSituationLoaded" class="column gap-4">
            <AppControlBookingSummary
                :heading-tag="headingTag"
                :name="contactNameSaved"
                :departure="departureLabel"
                :voyage-status="tripCard?.voyage?.status"
                :status="status"
                :explanation="statusExplanation"
                :attendance="attendanceLabel"
                :blocked-reasons="blockedReasons"
            >
                <div class="column gap-2 mt-1">
                    <q-btn
                        v-if="boardLabel"
                        :unelevated="otherDayNotice === ''"
                        :outline="otherDayNotice !== ''"
                        no-caps
                        color="primary"
                        icon="how_to_reg"
                        class="min-h-11! wrap-anywhere"
                        :label="boardLabel"
                        :loading="isCheckingIn"
                        @click="onBoard"
                    />
                    <q-btn
                        v-if="canRestoreBooking"
                        unelevated
                        no-caps
                        color="primary"
                        class="min-h-11!"
                        :label="t('programsControlAdmin.restoreBooking')"
                        :loading="isRestoring"
                        @click="confirmRestoreBooking"
                    />
                    <q-btn
                        v-if="status === 'pending' || status === 'expired'"
                        outline
                        no-caps
                        color="primary"
                        class="min-h-11!"
                        :label="t('programsControlAdmin.confirmBooking')"
                        :loading="isConfirming"
                        @click="onConfirmBooking"
                    />
                    <q-btn
                        v-if="canUndoCheckIn"
                        outline
                        no-caps
                        color="primary"
                        class="min-h-11!"
                        :label="t('programsControl.undoCheckIn')"
                        @click="onUndoCheckIn"
                    />
                </div>
            </AppControlBookingSummary>

            <AppCardSection>
                <section aria-labelledby="booking-details-title">
                    <component :is="headingTag" id="booking-details-title" class="text-subtitle1 m-0 mb-3" tabindex="-1" data-focus-anchor>
                        {{ t('programsControlAdmin.bookingDetails') }}
                    </component>
                    <AppTicketConstraintNotice
                        :constraints="ticketConstraints"
                        :quantities="ticketQuantities"
                        :ticket-type-titles-by-id="ticketTypeTitlesById"
                    />
                    <AppForm ref="formRef" @submit="onSaveSubmit">
                        <!-- Quasar keeps room for an error under each field: a small gap is enough, and a text about the field goes up into that room. -->
                        <div class="column gap-1">
                            <q-select
                                v-model="tripId"
                                v-bind="tripIdProps"
                                outlined
                                emit-value
                                map-options
                                :options="tripOptions"
                                :label="t('programsControlAdmin.trip')"
                                :disable="isBusy || settledLocks.tripReason !== ''"
                                :error="tripIdProps.error || tripBlockedReason !== ''"
                                :error-message="tripIdProps.errorMessage || tripBlockedReason"
                                :display-value="selectedTrip === null ? '' : undefined"
                                :aria-describedby="settledLocks.tripReason ? 'booking-trip-lock' : undefined"
                            />
                            <p v-if="settledLocks.tripReason" id="booking-trip-lock" class="text-body2 -mt-4! mb-3!">
                                {{ settledLocks.tripReason }}
                            </p>
                            <q-input
                                v-model="contactName"
                                v-bind="contactNameProps"
                                outlined
                                :label="t('publicBooking.contactName')"
                                :disable="areFieldsLocked"
                                :aria-describedby="fieldsLockId"
                            />
                            <q-input
                                v-model="contactEmail"
                                v-bind="contactEmailProps"
                                outlined
                                type="email"
                                :label="t('publicBooking.contactEmailOptional')"
                                :disable="areFieldsLocked"
                                :aria-describedby="fieldsLockId ?? (hasNoEmail ? 'booking-no-email' : undefined)"
                            />
                            <p v-if="hasNoEmail" id="booking-no-email" class="text-body2 -mt-4! mb-3!">
                                {{ t('programsControlAdmin.noEmailHint') }}
                            </p>
                            <q-input
                                v-model="contactPhone"
                                v-bind="contactPhoneProps"
                                outlined
                                type="tel"
                                :label="t('publicBooking.contactPhoneOptional')"
                                :disable="areFieldsLocked"
                                :aria-describedby="fieldsLockId"
                            />
                            <AppBookingCustomQuestionsFields
                                v-if="bookingQuestions.length > 0"
                                v-model:answers="customAnswers"
                                :questions="bookingQuestions"
                                :errors="customAnswerErrors"
                                :disabled="areFieldsLocked || settledLocks.areTicketsReadOnly"
                            />
                            <p v-if="settledLocks.saveReason" id="booking-save-lock" class="text-body2 mb-2!">
                                {{ settledLocks.saveReason }}
                            </p>
                            <div class="row gap-2">
                                <AppSubmitButton
                                    no-caps
                                    class="min-h-11!"
                                    :label="t('programsControlAdmin.saveBooking')"
                                    :disable="isDeleting || settledLocks.saveReason !== ''"
                                    :aria-describedby="settledLocks.saveReason ? 'booking-save-lock' : undefined"
                                />
                                <q-btn
                                    v-if="canCancelBooking"
                                    flat
                                    no-caps
                                    color="negative"
                                    class="min-h-11!"
                                    :label="t('programsControlAdmin.cancelBooking')"
                                    :loading="isCancelling"
                                    @click="confirmCancelBooking"
                                />
                                <q-btn
                                    v-if="canDeleteBooking"
                                    flat
                                    no-caps
                                    color="negative"
                                    icon="delete"
                                    class="min-h-11!"
                                    :label="t('common.delete')"
                                    :disable="isBusy || isCancelling"
                                    @click="confirmDeleteBooking"
                                />
                            </div>
                            <p v-if="cancelBlockedReason" id="booking-cancel-blocked" class="text-body2 mt-2! mb-0!">
                                {{ cancelBlockedReason }}
                            </p>
                        </div>
                    </AppForm>
                </section>
            </AppCardSection>

            <AppCardSection>
                <section aria-labelledby="booking-tickets-title">
                    <component :is="headingTag" id="booking-tickets-title" class="text-subtitle1 m-0 mb-1" tabindex="-1" data-focus-anchor>
                        {{ t('programsControlAdmin.ticketsSection', { count: ticketLines.length }) }}
                    </component>
                    <p v-if="ticketsLockReason" id="booking-tickets-lock" class="text-body2 mb-2!">
                        {{ ticketsLockReason }}
                    </p>
                    <p v-if="ticketLines.length === 0" class="text-body2 mb-2!">
                        {{ t('programsControlAdmin.noTickets') }}
                    </p>
                    <q-list v-else separator class="mb-2">
                        <AppControlBookingTicketRow
                            v-for="line in ticketLines"
                            :key="line.ticket.id"
                            :line="line"
                            :can-edit="!settledLocks.areTicketsReadOnly"
                            :can-remove="canRemoveTicket"
                            :lock-reason-id="ticketsLockReason ? 'booking-tickets-lock' : 'booking-cancel-blocked'"
                            @edit="openEditTicket(line.ticket)"
                            @remove="confirmDeleteTicket(line)"
                        />
                    </q-list>
                    <p v-if="addTicketBlockedReason" id="booking-add-ticket-blocked" class="text-body2 mb-2!">
                        {{ addTicketBlockedReason }}
                    </p>
                    <q-btn
                        outline
                        no-caps
                        color="primary"
                        icon="add"
                        class="min-h-11!"
                        :label="t('programsControlAdmin.addTicket')"
                        :disable="ticketsLockReason !== '' || addTicketBlockedReason !== ''"
                        :aria-describedby="addTicketLockId"
                        @click="openAddTicket"
                    />
                </section>
            </AppCardSection>
        </div>

        <AppBookingTicketDialog
            v-model:open="ticketDialogOpen"
            :title="editedTicketId === null ? t('programsControlAdmin.addTicket') : t('programsControlAdmin.editTicket')"
            :submit-label="editedTicketId === null ? t('programsControlAdmin.addTicket') : t('common.save')"
            :submitting="isSavingTicket"
            :initial-values="ticketInitialValues"
            :ticket-type-options="ticketTypeOptions"
            @submit="onSubmitTicket"
            @hide="restoreAfterDialog"
        >
            <template #notice="{ ticketTypeId }">
                <AppTicketConstraintNotice
                    v-if="ticketTypeId"
                    :constraints="ticketConstraints"
                    :quantities="ticketQuantitiesWith(ticketTypeId)"
                    :ticket-type-titles-by-id="ticketTypeTitlesById"
                />
            </template>
        </AppBookingTicketDialog>

        <AppControlPanelTicketSelectDialog
            v-model:open="checkInDialogOpen"
            :tickets="checkInTickets"
            :blocked-labels="checkInBlockedLabels"
            :title="t('programsControl.checkInWhoIsHere')"
            :notice="otherDayNotice"
            :confirm-label="(count) => t('programsControl.checkInCount', { count })"
            :cancel-label="t('common.cancel')"
            :ticket-type-titles-by-id="ticketTypeTitlesById"
            @confirm="onConfirmCheckIn"
            @hide="restoreAfterDialog"
        />
    </div>
</template>

<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';
import { useControlBookingEditForm } from '../../composables/useControlBookingEditForm';
import { useControlPanelFocus } from '../../composables/useControlPanelFocus';
import { useUnsavedChanges } from '../../composables/useUnsavedChanges';
import { focusFirstInvalidField } from '../../validation/focus-first-invalid-field';
import AppBookingCustomQuestionsFields from '../molecules/AppBookingCustomQuestionsFields.vue';
import AppBookingTicketDialog from '../molecules/AppBookingTicketDialog.vue';
import AppTicketConstraintNotice from '../molecules/AppTicketConstraintNotice.vue';
import AppCardSection from '../ui/AppCardSection.vue';
import AppForm from '../ui/AppForm.vue';
import AppSubmitButton from '../ui/AppSubmitButton.vue';
import AppControlBookingSummary from './AppControlBookingSummary.vue';
import AppControlBookingTicketRow from './AppControlBookingTicketRow.vue';
import AppControlPanelTicketSelectDialog from './AppControlPanelTicketSelectDialog.vue';

const props = withDefaults(
    defineProps<{
        bookingId: string;
        /** One level below the title of the page or of the dialog around the form. */
        headingTag?: 'h2' | 'h3';
    }>(),
    { headingTag: 'h3' },
);

const emit = defineEmits<{
    deleted: [];
}>();

const rootRef = useTemplateRef<HTMLElement>('rootRef');
const formRef = useTemplateRef<InstanceType<typeof AppForm>>('formRef');

const {
    t,
    currentBooking,
    showNotFound,
    status,
    contactNameSaved,
    departureLabel,
    tripCard,
    checkIn,
    currentLocks,
    settledLocks,
    canRestoreBooking,
    restoreBlockedReason,
    isRestoring,
    confirmRestoreBooking,
    isConfirming,
    onConfirmBooking,
    tripId,
    tripIdProps,
    tripOptions,
    selectedTrip,
    tripBlockedReason,
    contactName,
    contactNameProps,
    contactEmail,
    contactEmailProps,
    contactPhone,
    contactPhoneProps,
    bookingQuestions,
    customAnswers,
    customAnswerErrors,
    hasUnsavedChanges,
    isSubmitting,
    isDeleting,
    isCancelling,
    cancelBlockedReason,
    canCancelBooking,
    canDeleteBooking,
    onSaveSubmit,
    confirmCancelBooking,
    confirmDeleteBooking,
    ticketLines,
    isSituationLoaded,
    ticketConstraints,
    ticketQuantities,
    ticketQuantitiesWith,
    ticketsLockReason,
    addTicketBlockedReason,
    canRemoveTicket,
    openAddTicket,
    openEditTicket,
    confirmDeleteTicket,
    ticketTypeOptions,
    ticketTypeTitlesById,
    ticketDialogOpen,
    editedTicketId,
    ticketInitialValues,
    isSavingTicket,
    onSubmitTicket,
} = useControlBookingEditForm(() => props.bookingId, {
    onAnswersMissing: () => void focusFirstInvalidField(formRef.value),
    onDeleted: () => emit('deleted'),
});

const {
    hasBoarded,
    attendanceLabel,
    boardLabel,
    boardBlockedReason,
    otherDayNotice,
    canUndoCheckIn,
    isCheckingIn,
    checkInDialogOpen,
    checkInTickets,
    checkInBlockedLabels,
    onBoard,
    onConfirmCheckIn,
    onUndoCheckIn,
} = checkIn;

const statusExplanation = computed((): string => {
    switch (status.value) {
        case 'cancelled':
            return currentLocks.value.isCancelledByTrip
                ? t('programsControlAdmin.bookingCancelledByTripBanner')
                : t('programsControlAdmin.bookingCancelledBanner');
        case 'pending':
            return t('programsControlAdmin.bookingAwaitingConfirmationBanner');
        case 'expired':
            return t('programsControlAdmin.bookingNotConfirmedBanner');
        default:
            return '';
    }
});

const blockedReasons = computed(() =>
    [status.value === 'cancelled' ? '' : boardBlockedReason.value, restoreBlockedReason.value].filter(
        (reason) => reason !== '',
    ),
);

const isBusy = computed(() => isSubmitting.value || isDeleting.value);
const areFieldsLocked = computed(() => isBusy.value || settledLocks.value.isCancelledByTrip);
/** The reason is written under the first field. */
const fieldsLockId = computed(() => (settledLocks.value.isCancelledByTrip ? 'booking-trip-lock' : undefined));
const addTicketLockId = computed(() => {
    if (ticketsLockReason.value !== '') {
        return 'booking-tickets-lock';
    }
    return addTicketBlockedReason.value === '' ? undefined : 'booking-add-ticket-blocked';
});
const hasNoEmail = computed(() => String(contactEmail.value ?? '').trim() === '');

/** The buttons come and go with the check-in, the status and the tickets. */
const { restoreAfterDialog } = useControlPanelFocus(
    () => rootRef.value,
    [status, hasBoarded, boardLabel, ticketLines, ticketsLockReason, cancelBlockedReason, ticketDialogOpen, checkInDialogOpen],
);

const { confirmDiscard } = useUnsavedChanges(
    () => (hasUnsavedChanges.value ? [t('unsavedChanges.booking')] : []),
    () => isBusy.value || isSavingTicket.value,
);

/** Whoever closes the form asks first. */
defineExpose({ confirmDiscard });
</script>
