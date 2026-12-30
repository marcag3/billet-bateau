<template>
    <AppAuthFormLayout :title="t('publicCustomerLogin.title')" :subtitle="t('publicCustomerLogin.subtitle')"
        :error-message="errorMessage">
        <AppAlertBanner v-if="sentTo" variant="info" class="wrap-anywhere">
            {{ t('publicCustomerLogin.sent', { email: sentTo }) }}
        </AppAlertBanner>

        <AppForm v-else has-changes="not-asked" class="column gap-4" @submit="onSubmit">
            <q-input v-model="email" v-bind="emailProps" type="email" outlined dense autocomplete="email"
                :label="t('auth.email')" :disable="isSubmitting" />
            <AppSubmitButton no-caps class="full-width" :label="t('publicCustomerLogin.submit')" />
        </AppForm>
    </AppAuthFormLayout>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useForm } from 'vee-validate';
import { useI18n } from 'vue-i18n';
import { send as sendLink } from '../actions/App/Http/Controllers/Api/CustomerLinkController';
import AppAlertBanner from '../components/ui/AppAlertBanner.vue';
import AppAuthFormLayout from '../components/ui/AppAuthFormLayout.vue';
import AppForm from '../components/ui/AppForm.vue';
import AppSubmitButton from '../components/ui/AppSubmitButton.vue';
import { usePublicPageTitle } from '../composables/usePublicPageTitle';
import { useSentence } from '../composables/useSentence';
import { createForgotPasswordFormSchema, type ForgotPasswordFormValues } from '../models/auth.validation';
import { postPublicJson } from '../services/publicApi';
import { describeError } from '../utilities/describe-error';
import { createQuasarFieldBinder } from '../validation/quasar-vee-fields';

const { t, locale } = useI18n();
usePublicPageTitle(() => t('publicCustomerLogin.title'));

const errorMessage = useSentence();
const sentTo = ref('');

const { handleSubmit, defineField, isSubmitting } = useForm<ForgotPasswordFormValues>({
    validationSchema: computed(() => createForgotPasswordFormSchema(t)),
    initialValues: { email: '' },
});
const [email, emailProps] = createQuasarFieldBinder(defineField)('email');

const onSubmit = handleSubmit(async (values) => {
    errorMessage.value = '';

    try {
        await postPublicJson(sendLink.url(), {
            email: values.email.trim(),
            locale: String(locale.value) === 'fr' ? 'fr' : 'en',
        });
        sentTo.value = values.email.trim();
    } catch (error) {
        errorMessage.value = () => describeError(error, t('publicCustomerLogin.failed'));
    }
});
</script>
