<template>
    <div class="column gap-2">
        <q-form v-if="isCorrecting" ref="formRef" v-bind="{ novalidate: true }" class="column gap-2 text-left"
            @submit="onCorrect">
            <!-- Read-only rather than disabled while it is sent: the focus stays. -->
            <q-input ref="inputRef" v-model="newEmail" v-bind="{ ...newEmailProps, 'aria-required': 'true' }" outlined
                type="email" autocomplete="email" :readonly="pendingRequest !== null"
                :label="t('publicBooking.contactEmail')" />
            <div class="row gap-2 justify-end">
                <q-btn flat no-caps color="primary" class="min-h-11!" :label="t('publicBooking.correctCancel')"
                    :disable="pendingRequest !== null" @click="closeForm" />
                <q-btn color="primary" no-caps type="submit" class="min-h-11!" :label="t('publicBooking.correctSubmit')"
                    :loading="pendingRequest === 'correct'" />
            </div>
        </q-form>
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
import type { QBtn, QForm, QInput } from 'quasar';
import { useForm } from 'vee-validate';
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import {
    createPublicBookingEmailFormSchema,
    type PublicBookingEmailFormValues,
} from '../../models/public-booking/public-booking.validation';
import { PublicApiRequestError } from '../../services/publicApi';
import { focusFirstInvalidField } from '../../validation/focus-first-invalid-field';
import { createQuasarFieldBinder } from '../../validation/quasar-vee-fields';
import AppAlertBanner from '../ui/AppAlertBanner.vue';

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
const errorMessage = ref('');
const statusMessage = ref('');
const formRef = useTemplateRef<QForm>('formRef');
const inputRef = useTemplateRef<QInput>('inputRef');
const correctButtonRef = useTemplateRef<QBtn>('correctButtonRef');

const { handleSubmit, defineField, resetForm, setErrors } = useForm<PublicBookingEmailFormValues>({
    validationSchema: computed(() => createPublicBookingEmailFormSchema(t)),
});
const [newEmail, newEmailProps] = createQuasarFieldBinder(defineField)('contact_email');

function clearMessages(): void {
    errorMessage.value = '';
    statusMessage.value = '';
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

/** What the server refused, or a sentence for a request that failed. */
function refusalOf(error: unknown): { field: string; message: string } {
    if (!(error instanceof PublicApiRequestError) || (error.status !== 422 && error.status !== 429)) {
        return { field: '', message: t('publicBooking.emailRequestFailed') };
    }
    return { field: error.payload.errors?.contact_email?.[0] ?? '', message: error.message };
}

async function onResend(): Promise<void> {
    clearMessages();
    try {
        await props.resend();
        statusMessage.value = t('publicBooking.emailResent', { email: props.email });
    } catch (error) {
        errorMessage.value = refusalOf(error).message;
        emit('refused');
    }
}

const send = handleSubmit(async ({ contact_email: email }) => {
    const isSameAddress = email.toLowerCase() === props.email.trim().toLowerCase();
    try {
        await props.correct(email);
        statusMessage.value = t(isSameAddress ? 'publicBooking.emailResent' : 'publicBooking.emailCorrected', { email });
        await closeForm();
    } catch (error) {
        const { field, message } = refusalOf(error);
        if (field !== '') {
            setErrors({ contact_email: field });
        } else {
            errorMessage.value = message;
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
    await focusFirstInvalidField(formRef.value);
}
</script>
