<template>
    <AppAuthFormLayout
        :title="t('auth.forgotPassword.title')"
        :subtitle="t('auth.forgotPassword.subtitle')"
        :error-message="errorMessage"
    >
        <template v-if="successMessage">
            <AppAlertBanner variant="info">
                {{ successMessage }}
            </AppAlertBanner>

            <div class="text-center mt-4">
                <router-link
                    class="text-primary"
                    :to="{ name: 'login' }"
                >
                    {{ t('auth.forgotPassword.backToSignIn') }}
                </router-link>
            </div>
        </template>

        <template v-else>
            <AppForm has-changes="not-asked" class="column gap-4" @submit="submitForgotPassword">
                <q-input
                    v-model="email"
                    v-bind="emailProps"
                    type="email"
                    outlined
                    dense
                    autocomplete="username"
                    :label="t('auth.email')"
                    :disable="isSubmitting"
                />

                <AppSubmitButton
                    :label="t('auth.forgotPassword.submit')"
                    class="full-width"
                />
            </AppForm>

            <div class="text-center mt-4">
                <router-link
                    class="text-primary"
                    :to="{ name: 'login' }"
                >
                    {{ t('auth.forgotPassword.backToSignIn') }}
                </router-link>
            </div>
        </template>
    </AppAuthFormLayout>
</template>

<script setup lang="ts">
import { useForm } from 'vee-validate';
import { useI18n } from 'vue-i18n';
import { computed, ref } from 'vue';
import { requestPasswordReset } from '../models/auth.api';
import {
    createForgotPasswordFormSchema,
    type ForgotPasswordFormValues,
} from '../models/auth.validation';
import { describeError } from '../utilities/describe-error';
import { createQuasarFieldBinder } from '../validation/quasar-vee-fields';
import AppAlertBanner from '../components/ui/AppAlertBanner.vue';
import AppAuthFormLayout from '../components/ui/AppAuthFormLayout.vue';
import AppForm from '../components/ui/AppForm.vue';
import AppSubmitButton from '../components/ui/AppSubmitButton.vue';
import { useSentence } from '../composables/useSentence';

const { t } = useI18n();

const errorMessage = useSentence();
const successMessage = ref('');

const validationSchema = computed(() => createForgotPasswordFormSchema(t));
const { handleSubmit, defineField, isSubmitting } = useForm<ForgotPasswordFormValues>({
    validationSchema,
    initialValues: {
        email: '',
    } satisfies ForgotPasswordFormValues,
});

const quasarField = createQuasarFieldBinder(defineField);
const [email, emailProps] = quasarField('email');

const submitForgotPassword = handleSubmit(async (values) => {
    errorMessage.value = '';

    try {
        successMessage.value = await requestPasswordReset({
            email: values.email.trim(),
        });
    } catch (error) {
        errorMessage.value = () => describeError(error, t('auth.forgotPassword.unableSend'));
    }
});
</script>
