<template>
    <q-page class="p-4">
        <AppPageHeader :title="t('profile.title')" />

        <AppLoadFailureNotice
            v-if="!isProfileKnown && sessionCheck.error.value !== null"
            :error="sessionCheck.error.value"
            :fallback="t('auth.unableVerifySession')"
            :is-retrying="sessionCheck.isLoading.value"
            @retry="sessionCheck.load"
        />

        <q-spinner v-else-if="!isProfileKnown && sessionCheck.isLoading.value" color="primary" size="42px" />

        <template v-else-if="isProfileKnown">
            <AppCardSection :label="t('profile.profileSection')">
                <AppForm :has-changes="hasProfileChanges" @submit="submitProfile">
                    <div class="column gap-4">
                        <q-input
                            v-model="profileName"
                            v-bind="profileNameProps"
                            outlined
                            dense
                            autocomplete="name"
                            :label="t('profile.name')"
                            :disable="isProfileSubmitting"
                        />

                        <q-input
                            v-model="profileEmail"
                            v-bind="profileEmailProps"
                            outlined
                            dense
                            type="email"
                            autocomplete="email"
                            :label="t('profile.email')"
                            :disable="isProfileSubmitting"
                        />

                        <AppAlertBanner
                            v-if="authStore.user?.pending_email && !isChangingEmail"
                            variant="info"
                            role="status"
                            class="mb-0! wrap-anywhere"
                        >
                            {{ t('profile.emailWaiting', { email: authStore.user.pending_email }) }}
                        </AppAlertBanner>

                        <q-input
                            v-if="isChangingEmail"
                            v-model="profileCurrentPassword"
                            v-bind="profileCurrentPasswordProps"
                            outlined
                            dense
                            type="password"
                            autocomplete="current-password"
                            :label="t('profile.currentPassword')"
                            :hint="t('profile.currentPasswordForEmailHint')"
                            :disable="isProfileSubmitting"
                        />

                        <div>
                            <AppSubmitButton :label="t('profile.saveProfile')" />
                        </div>
                    </div>
                </AppForm>
            </AppCardSection>

            <div class="mt-4">
                <AppCardSection :label="t('profile.passwordSection')">
                    <AppForm :has-changes="hasPasswordChanges" @submit="submitPassword">
                        <div class="column gap-4">
                            <q-input
                                v-model="currentPassword"
                                v-bind="currentPasswordProps"
                                type="password"
                                outlined
                                dense
                                autocomplete="current-password"
                                :label="t('profile.currentPassword')"
                                :disable="isPasswordSubmitting"
                            />

                            <q-input
                                v-model="password"
                                v-bind="passwordProps"
                                type="password"
                                outlined
                                dense
                                autocomplete="new-password"
                                :label="t('profile.newPassword')"
                                :disable="isPasswordSubmitting"
                            />

                            <q-input
                                v-model="passwordConfirmation"
                                v-bind="passwordConfirmationProps"
                                type="password"
                                outlined
                                dense
                                autocomplete="new-password"
                                :label="t('profile.confirmPassword')"
                                :disable="isPasswordSubmitting"
                            />

                            <div>
                                <AppSubmitButton
                                    :label="t('profile.changePassword')"
                                />
                            </div>
                        </div>
                    </AppForm>
                </AppCardSection>
            </div>
        </template>
    </q-page>
</template>

<script setup lang="ts">
import { useForm } from 'vee-validate';
import { useI18n } from 'vue-i18n';
import { computed, ref, watch } from 'vue';
import { useAuthStore } from '../store/auth.store';
import { changePassword, updateProfile } from '../models/profile.api';
import {
    createChangePasswordFormSchema,
    createProfileFormSchema,
    type ChangePasswordFormValues,
    type ProfileFormValues,
} from '../models/profile.validation';
import { cleanText } from '../utilities/clean-text';
import { createQuasarFieldBinder } from '../validation/quasar-vee-fields';
import { useFormBaseline } from '../composables/useFormBaseline';
import { useNotifyAsyncAction } from '../composables/useNotifyAsyncAction';
import { useServerLoad } from '../composables/useServerLoad';
import { usePageLayout } from '../composables/usePageLayout';
import AppLoadFailureNotice from '../components/molecules/AppLoadFailureNotice.vue';
import AppAlertBanner from '../components/ui/AppAlertBanner.vue';
import AppCardSection from '../components/ui/AppCardSection.vue';
import AppForm from '../components/ui/AppForm.vue';
import AppPageHeader from '../components/ui/AppPageHeader.vue';
import AppSubmitButton from '../components/ui/AppSubmitButton.vue';

const { t } = useI18n();
const authStore = useAuthStore();
const { runWithNotify } = useNotifyAsyncAction();

usePageLayout({ documentTitleKey: 'profile.title' });

const profileValidationSchema = computed(() => createProfileFormSchema(t, () => isChangingEmail.value));
const {
    handleSubmit: handleProfileSubmit,
    defineField: defineProfileField,
    isSubmitting: isProfileSubmitting,
    resetForm: resetProfileForm,
    resetField: resetProfileField,
} = useForm<ProfileFormValues>({
    validationSchema: profileValidationSchema,
    initialValues: {
        name: '',
        email: '',
        currentPassword: '',
    } satisfies ProfileFormValues,
});

const profileField = createQuasarFieldBinder(defineProfileField);
const [profileName, profileNameProps] = profileField('name');
const [profileEmail, profileEmailProps] = profileField('email');
const [profileCurrentPassword, profileCurrentPasswordProps] = profileField('currentPassword');

const { hasChanges: hasProfileChanges, markUnchanged: markProfileUnchanged } = useFormBaseline(() => [
    profileName.value,
    profileEmail.value,
    profileCurrentPassword.value,
]);

const isChangingEmail = computed(
    () =>
        cleanText(String(profileEmail.value ?? '')).toLowerCase() !==
        String(authStore.user?.email ?? '').toLowerCase(),
);

// The password field comes and goes with the change: an earlier refusal does not make it red when it appears.
watch(isChangingEmail, () => resetProfileField('currentPassword'));

/** After a start without the server, the app knows whose local data it opened, but neither their name nor their email. */
const sessionCheck = useServerLoad(() => authStore.verifySession());
const isProfileKnown = ref(false);

function fillProfileForm(): void {
    resetProfileForm({
        values: {
            name: String(authStore.user?.name ?? ''),
            email: String(authStore.user?.email ?? ''),
            currentPassword: '',
        },
    });
    markProfileUnchanged();
}

watch(
    () => authStore.user,
    (user, previousUser) => {
        if (user == null) {
            return;
        }

        isProfileKnown.value = true;

        // The app checks the session again each time the network returns: what someone is typing stays.
        if (previousUser == null || previousUser.id !== user.id || !hasProfileChanges.value) {
            fillProfileForm();
        }
    },
    { immediate: true },
);

if (!isProfileKnown.value) {
    void sessionCheck.load();
}

const passwordValidationSchema = computed(() => createChangePasswordFormSchema(t));
const {
    handleSubmit: handlePasswordSubmit,
    defineField: definePasswordField,
    isSubmitting: isPasswordSubmitting,
    resetForm: resetPasswordForm,
} = useForm<ChangePasswordFormValues>({
    validationSchema: passwordValidationSchema,
    initialValues: {
        currentPassword: '',
        password: '',
        passwordConfirmation: '',
    } satisfies ChangePasswordFormValues,
});

const passwordField = createQuasarFieldBinder(definePasswordField);
const [currentPassword, currentPasswordProps] = passwordField('currentPassword');
const [password, passwordProps] = passwordField('password');
const [passwordConfirmation, passwordConfirmationProps] =
    passwordField('passwordConfirmation');
const { hasChanges: hasPasswordChanges } = useFormBaseline(() => [
    currentPassword.value,
    password.value,
    passwordConfirmation.value,
]);

const submitProfile = handleProfileSubmit(async (values) => {
    await runWithNotify(
        async () => {
            const user = await updateProfile({
                name: values.name,
                email: values.email,
                currentPassword: isChangingEmail.value ? values.currentPassword : undefined,
            });
            authStore.updateAccount(user);
            fillProfileForm();
        },
        {
            successMessage: t(isChangingEmail.value ? 'profile.emailLinkSent' : 'profile.profileUpdated'),
            errorGeneric: t('profile.unableUpdateProfile'),
        },
    );
});

const submitPassword = handlePasswordSubmit(async (values) => {
    await runWithNotify(
        async () => {
            await changePassword({
                currentPassword: values.currentPassword,
                password: values.password,
                passwordConfirmation: values.passwordConfirmation,
            });
            resetPasswordForm();
        },
        {
            successMessage: t('profile.passwordChanged'),
            errorGeneric: t('profile.unableChangePassword'),
        },
    );
});
</script>
