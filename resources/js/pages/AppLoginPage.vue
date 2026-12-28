<template>
    <AppAuthFormLayout
        :title="t('auth.signIn')"
        :subtitle="t('auth.authenticateWorkspace')"
        :error-message="errorMessage"
    >
        <AppAlertBanner
            v-if="showPasswordResetSuccess"
            variant="info"
            class="mb-4"
        >
            {{ t('auth.passwordResetSuccess') }}
        </AppAlertBanner>

        <AppAlertBanner
            v-if="authStore.isPastSessionLimit"
            variant="warning"
        >
            {{ t('auth.sessionLimit.reached') }}
        </AppAlertBanner>

        <AppAlertBanner
            v-if="unsentWriteCount > 0"
            variant="warning"
        >
            {{ t('auth.unsentChangesWaiting') }}
        </AppAlertBanner>

        <template v-if="googleOauthEnabled">
            <q-btn
                outline
                color="primary"
                :label="t('auth.continueWithGoogle')"
                class="full-width"
                :disable="isSubmitting"
                @click="signInWithGoogle"
            />

            <div class="text-center text-grey-9 my-4">
                {{ t('auth.orContinueWithEmail') }}
            </div>
        </template>

        <AppForm class="column gap-4" @submit="submitLogin">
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

            <q-input
                v-model="password"
                v-bind="passwordProps"
                type="password"
                outlined
                dense
                autocomplete="current-password"
                :label="t('auth.password')"
                :disable="isSubmitting"
            />

            <q-checkbox
                v-model="remember"
                :label="t('auth.rememberMe')"
                :disable="isSubmitting"
            />

            <AppSubmitButton :label="t('auth.signIn')" class="full-width" />
        </AppForm>

        <div class="text-center mt-4">
            <router-link
                class="text-primary"
                :to="{ name: 'forgot-password' }"
            >
                {{ t('auth.forgotPasswordLink') }}
            </router-link>
        </div>
    </AppAuthFormLayout>
</template>

<script setup lang="ts">
import { useForm } from 'vee-validate';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { computed, onMounted, ref, watch } from 'vue';
import { createLoginFormSchema, type LoginFormValues } from '../models/auth.validation';
import { createQuasarFieldBinder } from '../validation/quasar-vee-fields';
import { countUnsentWrites } from '../powersync/bootstrap';
import { useAuthStore } from '../store/auth.store';
import { describeError } from '../utilities/describe-error';
import { getAppAuthConfig } from '../utilities/auth-config';
import { redirect as googleRedirect } from '../routes/auth/google';
import { sanitizeRedirectPath } from '../utilities/safe-redirect-path';
import AppAlertBanner from '../components/ui/AppAlertBanner.vue';
import AppAuthFormLayout from '../components/ui/AppAuthFormLayout.vue';
import AppForm from '../components/ui/AppForm.vue';
import AppSubmitButton from '../components/ui/AppSubmitButton.vue';
import { useSentence } from '../composables/useSentence';

const authStore = useAuthStore();
const route = useRoute();
const router = useRouter();
const { t } = useI18n();

const remember = ref(true);
const errorMessage = useSentence();
const unsentWriteCount = ref(0);
const googleOauthEnabled = getAppAuthConfig().google_oauth_enabled;
const showPasswordResetSuccess = computed(() => route.query.reset === 'success');

const oauthErrorMessages: Record<string, string> = {
    google_account_not_found: 'auth.googleAccountNotFound',
    google_account_not_linked: 'auth.googleAccountNotLinked',
    google_failed: 'auth.googleFailed',
    google_denied: 'auth.googleDenied',
};

onMounted(() => {
    const errorKey = typeof route.query.error === 'string' ? route.query.error : '';
    const messageKey = oauthErrorMessages[errorKey];

    if (messageKey) {
        errorMessage.value = () => t(messageKey);
    }

    void showUnsentWrites();
});

async function showUnsentWrites(): Promise<void> {
    // The other tab is erasing them, with the agreement of the person.
    if (authStore.isSignedOutElsewhere) {
        return;
    }

    try {
        unsentWriteCount.value = await countUnsentWrites();
    } catch (error) {
        console.error('The unsent writes could not be counted:', error);
    }
}

function signInWithGoogle() {
    // The app would give way to the error page of the browser.
    if (!navigator.onLine) {
        errorMessage.value = () => t('connection.serverUnreachable');
        return;
    }

    const redirectTarget =
        typeof route.query.redirect === 'string'
            ? router.resolve(sanitizeRedirectPath(route.query.redirect)).href
            : undefined;

    window.location.assign(
        googleRedirect.url(
            redirectTarget
                ? {
                      query: {
                          redirect: redirectTarget,
                      },
                  }
                : undefined,
        ),
    );
}

const validationSchema = computed(() => createLoginFormSchema(t));
const { handleSubmit, defineField, isSubmitting } = useForm<LoginFormValues>({
    validationSchema,
    initialValues: {
        email: import.meta.env.DEV ? 'test@example.com' : '',
        password: import.meta.env.DEV ? 'password' : '',
    } satisfies LoginFormValues,
});

const quasarField = createQuasarFieldBinder(defineField);

const [email, emailProps] = quasarField('email');
const [password, passwordProps] = quasarField('password');

const submitLogin = handleSubmit(async (values) => {
    errorMessage.value = '';

    try {
        await authStore.login({
            email: values.email.trim(),
            password: values.password,
            remember: remember.value,
        });

        await openRequestedPage();
    } catch (error) {
        errorMessage.value = () => describeError(error, t('auth.unableAuthenticate'));
    }
});

async function openRequestedPage(): Promise<void> {
    await router.replace(
        sanitizeRedirectPath(typeof route.query.redirect === 'string' ? route.query.redirect : null),
    );
}

/** The server confirmed a session that was still valid, or another tab signed in, perhaps while this page was loading. */
watch(
    () => authStore.isAuthenticated,
    (isAuthenticated) => {
        if (isAuthenticated && !isSubmitting.value) {
            void openRequestedPage();
        }
    },
    { immediate: true },
);
</script>
