<template>
    <q-form class="column gap-4 p-4" @submit="emit('submit', $event)">
        <q-banner v-if="submitError.length > 0" rounded class="bg-red-1 text-negative">
            {{ submitError }}
        </q-banner>
        <q-input v-model="contactName" v-bind="contactNameProps" outlined :disable="isSubmitting"
            :label="t('publicBooking.contactName')" />
        <q-input v-model="contactEmail" v-bind="contactEmailProps" outlined type="email" :disable="isSubmitting"
            :label="t('publicBooking.contactEmail')" />
        <q-input v-model="contactPhone" v-bind="contactPhoneProps" outlined type="tel" :disable="isSubmitting"
            :label="t('publicBooking.contactPhone')" />
        <AppCountrySelect v-model="country" v-bind="countryProps" :disable="isSubmitting"
            :label="t('publicBooking.country')" />
        <div v-if="customQuestions.length > 0">
            <q-input v-for="(question, index) in customQuestions" :key="`${index}-${question}`"
                v-model="customAnswers[index]" outlined :disable="isSubmitting" :label="question"
                :error="customAnswerErrors[index] !== undefined" :error-message="customAnswerErrors[index] ?? ''" />
        </div>
        <div>
            <slot name="summary" />
        </div>
        <div class="row gap-2 mt-2 justify-between">
            <q-btn flat no-caps color="primary" :label="t('publicBooking.back')" @click="emit('back')" />
            <q-btn color="primary" no-caps type="submit" :label="t('publicBooking.submitBook')" :loading="isSubmitting"
                :disable="!canSubmit || isSubmitting" />
        </div>
    </q-form>
</template>

<script setup lang="ts">
import type { BaseFieldProps } from 'vee-validate';
import { useI18n } from 'vue-i18n';
import AppCountrySelect from '../molecules/AppCountrySelect.vue';

type QuasarVeeFieldProps = BaseFieldProps & { error: boolean; errorMessage: string };

defineProps<{
    contactNameProps: QuasarVeeFieldProps;
    contactEmailProps: QuasarVeeFieldProps;
    contactPhoneProps: QuasarVeeFieldProps;
    countryProps: QuasarVeeFieldProps;
    submitError: string;
    isSubmitting: boolean;
    canSubmit: boolean;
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
</script>
