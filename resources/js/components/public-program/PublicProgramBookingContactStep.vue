<template>
    <!-- `novalidate`: the browser would show its own message, for one field at a time. -->
    <q-form ref="formRef" v-bind="{ novalidate: true }" class="column gap-4 p-4" @submit="emit('submit', $event)">
        <p class="text-body2 m-0!">{{ t('publicBooking.requiredFields') }}</p>
        <q-input v-model="contactName" v-bind="{ ...contactNameProps, 'aria-required': 'true' }"
            outlined autocomplete="name" :disable="isSubmitting" :label="t('publicBooking.contactName')" />
        <q-input v-model="contactEmail" v-bind="{ ...contactEmailProps, 'aria-required': 'true' }"
            outlined type="email" autocomplete="email" :disable="isSubmitting" :label="t('publicBooking.contactEmail')" />
        <q-input v-model="contactPhone" v-bind="contactPhoneProps"
            outlined type="tel" autocomplete="tel" :disable="isSubmitting" :label="t('publicBooking.contactPhoneOptional')" />
        <AppCountrySelect v-model="country" v-bind="{ ...countryProps, 'aria-required': 'true' }"
            :disable="isSubmitting" :label="t('publicBooking.country')" />
        <AppBookingCustomQuestionsFields v-if="customQuestions.length > 0" v-model:answers="customAnswers" is-required
            :questions="customQuestions" :errors="customAnswerErrors" :disabled="isSubmitting" />
        <div>
            <slot name="summary" />
        </div>
        <!-- Next to the button that was pressed: the top of the form may be out of view. -->
        <AppAlertBanner v-if="submitError.length > 0" variant="error" role="alert" class="mb-0!">
            {{ submitError }}
        </AppAlertBanner>
        <div class="row gap-2 mt-2 justify-between">
            <q-btn flat no-caps color="primary" :label="t('publicBooking.back')" @click="emit('back')" />
            <q-btn color="primary" no-caps type="submit" :label="t('publicBooking.submitBook')"
                :loading="isSubmitting" />
        </div>
    </q-form>
</template>

<script setup lang="ts">
import type { QForm } from 'quasar';
import type { BaseFieldProps } from 'vee-validate';
import { useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { focusFirstInvalidField } from '../../validation/focus-first-invalid-field';
import AppBookingCustomQuestionsFields from '../molecules/AppBookingCustomQuestionsFields.vue';
import AppCountrySelect from '../molecules/AppCountrySelect.vue';
import AppAlertBanner from '../ui/AppAlertBanner.vue';

type QuasarVeeFieldProps = BaseFieldProps & { error: boolean; errorMessage: string };

defineProps<{
    contactNameProps: QuasarVeeFieldProps;
    contactEmailProps: QuasarVeeFieldProps;
    contactPhoneProps: QuasarVeeFieldProps;
    countryProps: QuasarVeeFieldProps;
    submitError: string;
    isSubmitting: boolean;
    customQuestions: string[];
    customAnswerErrors: Record<number, string>;
}>();

const emit = defineEmits<{
    submit: [Event];
    back: [];
}>();

const contactName = defineModel<string>('contactName', { required: true });
const contactEmail = defineModel<string>('contactEmail', { required: true });
const contactPhone = defineModel<string>('contactPhone', { required: true });
const country = defineModel<string>('country', { required: true });
const customAnswers = defineModel<string[]>('customAnswers', { required: true });

const { t } = useI18n();

const formRef = useTemplateRef<QForm>('formRef');

defineExpose({ focusFirstError: () => focusFirstInvalidField(formRef.value) });
</script>
