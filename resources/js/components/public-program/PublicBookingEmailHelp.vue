<template>
    <div class="column gap-2">
        <AppForm v-if="isCorrecting" has-changes="not-asked" class="column gap-2 text-left"
            @submit="onCorrect">
            <!-- Read-only rather than disabled while it is sent: the focus stays. -->
            <q-input ref="inputRef" v-model="newEmail" v-bind="{ ...newEmailProps, 'aria-required': 'true' }" outlined
                type="email" autocomplete="email" :readonly="pendingRequest !== null"
                :label="t('publicBooking.contactEmail')" />
            <div class="row gap-2 justify-end">
                <q-btn flat no-caps color="primary" class="min-h-11!" :label="t('publicBooking.correctCancel')"
                    :disable="pendingRequest !== null" @click="closeForm" />
                <AppSubmitButton no-caps class="min-h-11!" :label="t('publicBooking.correctSubmit')" />
            </div>
        </AppForm>
        <div v-else class="row gap-2 justify-center">
            <q-btn outline no-caps color="primary" class="min-h-11!" :label="t('publicBooking.resendEmail')"
                :loading="pendingRequest === 'resend'" @click="onResend" />
            <q-btn ref="correctButtonRef" outline no-caps color="primary" class="min-h-11!"
                :label="t('publicBooking.correctEmail')" :disable="pendingRequest !== null" @click="openForm" />
        </div>
        <AppAlertBanner v-if="errorMessage" variant="error" role="alert" class="mb-0!">{{ errorMessage }}</AppAlertBanner>
        <!-- Always there: a screen reader only reads what changes in it. -->
        <p role="status" data-testid="hold-status" class="text-body2 mb-0! wrap-anywhere">{{ statusMessage }}</p>
    </div>
</template>

<script setup lang="ts">
import type { QBtn, QInput } from 'quasar';
import { useForm } from 'vee-validate';
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useSentence } from '../../composables/useSentence';
import {
    createPublicBookingEmailFormSchema,
    type PublicBookingEmailFormValues,
} from '../../models/public-booking/public-booking.validation';
import { JsonRequestError } from '../../services/http.client';
import { describeError } from '../../utilities/describe-error';
import { createQuasarFieldBinder, type RefusedFields } from '../../validation/quasar-vee-fields';
import AppAlertBanner from '../ui/AppAlertBanner.vue';
import AppForm from '../ui/AppForm.vue';
import AppSubmitButton from '../ui/AppSubmitButton.vue';

/** For a guest whose confirmation email does not come. */
const props = defineProps<{
    email: string;
    pendingRequest: 'resend' | 'correct' | null;
    resend: () => Promise<void>;
    correct: (email: string) => Promise<void>;
}>();

const emit = defineEmits<{
    /** The booking may no longer be what the page shows. */
    refused: [];
}>();

const { t } = useI18n();

const isCorrecting = ref(false);
const errorMessage = useSentence();
const statusMessage = useSentence();
const refusedFields = ref<RefusedFields>({});
const inputRef = useTemplateRef<QInput>('inputRef');
const correctButtonRef = useTemplateRef<QBtn>('correctButtonRef');

const { handleSubmit, defineField, resetForm } = useForm<PublicBookingEmailFormValues>({
    validationSchema: computed(() => createPublicBookingEmailFormSchema(t)),
});
const [newEmail, newEmailProps] = createQuasarFieldBinder(defineField, refusedFields)('contact_email');

function clearMessages(): void {
    errorMessage.value = '';
    statusMessage.value = '';
    refusedFields.value = {};
}

async function openForm(): Promise<void> {
    clearMessages();
    resetForm({ values: { contact_email: props.email } });
    isCorrecting.value = true;
    await nextTick();
    inputRef.value?.focus();
}

async function closeForm(): Promise<void> {
    errorMessage.value = '';
    isCorrecting.value = false;
    await nextTick();
    (correctButtonRef.value?.$el as HTMLElement | undefined)?.focus();
}

async function onResend(): Promise<void> {
    clearMessages();
    const { email } = props;
    try {
        await props.resend();
        statusMessage.value = () => t('publicBooking.emailResent', { email });
    } catch (error) {
        errorMessage.value = () => describeError(error, t('publicBooking.emailRequestFailed'));
        emit('refused');
    }
}

const send = handleSubmit(async ({ contact_email: email }) => {
    const isSameAddress = email.toLowerCase() === props.email.trim().toLowerCase();
    try {
        await props.correct(email);
        statusMessage.value = () =>
            t(isSameAddress ? 'publicBooking.emailResent' : 'publicBooking.emailCorrected', { email });
        await closeForm();
    } catch (error) {
        const refusedEmail = error instanceof JsonRequestError ? error.fieldErrors.contact_email?.[0] : undefined;
        if (refusedEmail !== undefined) {
            refusedFields.value = { contact_email: { value: newEmail.value, message: refusedEmail } };
        } else {
            errorMessage.value = () => describeError(error, t('publicBooking.emailRequestFailed'));
            emit('refused');
        }
    }
});

async function onCorrect(event?: Event): Promise<void> {
    if (props.pendingRequest !== null) {
        return;
    }
    clearMessages();
    await send(event);
}
</script>
