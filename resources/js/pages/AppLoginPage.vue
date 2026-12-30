<template>
    <AppAuthFormLayout
        :title="t('auth.signIn')"
        :subtitle="t('auth.authenticateWorkspace')"
        :error-message="errorMessage"
    >
        <AppAlertBanner
            v-if="hasResetPassword"
            variant="info"
            class="mb-4"
        >
            {{ t('auth.passwordResetSuccess') }}
        </AppAlertBanner>

        <AppAlertBanner
            v-if="isAppOpen"
            variant="info"
            class="wrap-anywhere"
        >
            {{ signedInName ? t('auth.openSession.named', { name: signedInName }) : t('auth.openSession.unnamed') }}
            <div class="mt-2">
                <q-btn
                    outline
                    no-caps
                    color="primary"
                    :label="signedInName ? t('auth.openSession.continueAs', { name: signedInName }) : t('auth.openSession.backToApp')"
                    :disable="isSubmitting"
                    @click="openRequestedPage"
                />
            </div>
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
                :loading="isLeavingForGoogle"
                :disable="isSubmitting"
                @click="signInWithGoogle"
            />

            <div class="text-center text-grey-9 my-4">
                {{ t('auth.orContinueWithEmail') }}
            </div>
        </template>

        <AppForm has-changes="not-asked" class="column gap-4" @submit="submitLogin">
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
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { countUnsentWrites } from '../powersync/bootstrap';
import { syncFacts } from '../powersync/sync-health-state';
import { expectSessionChangeAfterReturn, hasSignedOut, readSessionUserId } from '../store/auth-marker';
import { useAuthStore } from '../store/auth.store';
import { describeError } from '../utilities/describe-error';
import { getAppAuthConfig } from '../utilities/auth-config';
import { redirect as googleRedirect } from '../routes/auth/google';
import { sanitizeRedirectPath } from '../utilities/safe-redirect-path';
import AppAlertBanner from '../components/ui/AppAlertBanner.vue';
import AppAuthFormLayout from '../components/ui/AppAuthFormLayout.vue';
import AppForm from '../components/ui/AppForm.vue';
import AppSubmitButton from '../components/ui/AppSubmitButton.vue';
import { useConfirmDialog } from '../composables/useConfirmDialog';
import { useSentence } from '../composables/useSentence';

const authStore = useAuthStore();
const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const { outboxPendingCount } = getAppPowerSyncContext();
const { confirm } = useConfirmDialog();

const remember = ref(true);
const errorMessage = useSentence();
const unsentWriteCount = ref(0);
const googleOauthEnabled = getAppAuthConfig().google_oauth_enabled;
const hasResetPassword = route.query.reset === 'success';

const oauthErrorMessages: Record<string, string> = {
    google_account_not_found: 'auth.googleAccountNotFound',
    google_account_not_linked: 'auth.googleAccountNotLinked',
    google_failed: 'auth.googleFailed',
    google_denied: 'auth.googleDenied',
};

const oauthErrorKey = oauthErrorMessages[String(route.query.error)];
if (oauthErrorKey !== undefined) {
    errorMessage.value = () => t(oauthErrorKey);
}

/**
 * The app may be open for someone else: on a shared tablet, the session of the person before. Whoever is on this page
 * reads it, and chooses.
 */
const isAppOpen = computed(() => {
    // The store asks the browser, which Vue does not follow.
    void syncFacts.value.isBrowserOnline;

    return authStore.canAccessProtectedRoute();
});
const signedInName = computed(() => authStore.user?.name.trim() || authStore.user?.email);

onMounted(() => {
    void forgetOutcome();
    void showUnsentWrites();
});

/** Out of the address once it is on the page: it must not come back with a page load or the Back button. */
async function forgetOutcome(): Promise<void> {
    const { error, reset, ...query } = route.query;

    if (error !== undefined || reset !== undefined) {
        await router.replace({ query });
    }
}

// The session that is still open may send them meanwhile.
watch(outboxPendingCount, () => void showUnsentWrites());

async function showUnsentWrites(): Promise<void> {
    // The person agreed to lose them when they signed out, and they are being erased.
    if (hasSignedOut()) {
        return;
    }

    try {
        unsentWriteCount.value = await countUnsentWrites();
    } catch (error) {
        console.error('The unsent writes could not be counted:', error);
    }
}

/** Yes when the queue cannot be read: signing in with another account erases it. */
async function hasUnsentWrites(): Promise<boolean> {
    try {
        return (await countUnsentWrites()) > 0;
    } catch (error) {
        console.error('The unsent writes could not be counted:', error);
        return true;
    }
}

/** This tab closed because someone else signed in from another one: a sign-in here ends their session. */
const isOpenForSomeoneElse = (): boolean => authStore.isClosedByOtherTab && readSessionUserId() !== null;

let hasAcceptedLoss = false;

/**
 * Whether the sign-in can go on: asks first when it may erase changes of the session that is open. After an expired
 * session, the banner is enough: the same person usually comes back.
 *
 * @param emailInput none when the account is chosen elsewhere
 */
async function mayReplaceSession(emailInput?: string): Promise<boolean> {
    const isSamePerson =
        emailInput !== undefined && emailInput.trim().toLowerCase() === authStore.user?.email.toLowerCase();

    const isNobodySignedIn = authStore.localUserId() === null && !isOpenForSomeoneElse();

    if (hasAcceptedLoss || isSamePerson || isNobodySignedIn || !(await hasUnsentWrites())) {
        return true;
    }

    // Before the question: nobody should accept a loss for a sign-in that cannot happen.
    if (!navigator.onLine) {
        errorMessage.value = () => t('connection.serverUnreachable');
        return false;
    }

    return new Promise((resolve) => {
        confirm({
            title: t('auth.signIn'),
            message: t('auth.openSession.unsentChanges'),
            okLabel: t('auth.openSession.signInAnyway'),
            cancelLabel: t('auth.openSession.keepChanges'),
            isDestructive: true,
            onOk: () => {
                hasAcceptedLoss = true;
                resolve(true);
            },
            onCancel: () => resolve(false),
        });
    });
}

const isLeavingForGoogle = ref(false);

async function signInWithGoogle(): Promise<void> {
    if (isLeavingForGoogle.value) {
        return;
    }

    // The app would give way to the error page of the browser.
    if (!navigator.onLine) {
        errorMessage.value = () => t('connection.serverUnreachable');
        return;
    }

    isLeavingForGoogle.value = true;
    try {
        if (await mayReplaceSession()) {
            leaveForGoogle();
        }
    } finally {
        isLeavingForGoogle.value = false;
    }
}

function leaveForGoogle(): void {
    const redirectTarget =
        typeof route.query.redirect === 'string'
            ? router.resolve(sanitizeRedirectPath(route.query.redirect)).href
            : undefined;

    expectSessionChangeAfterReturn();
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
const { handleSubmit, defineField, isSubmitting, meta } = useForm<LoginFormValues>({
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

    if (!(await mayReplaceSession(values.email))) {
        return;
    }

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

/** Someone started to sign in here, perhaps not the person whose session is open. */
const isSomeoneSigningIn = computed(
    () => hasResetPassword || errorMessage.value !== '' || meta.value.dirty || isSubmitting.value,
);

/** The server confirmed a session that was still valid, or another tab signed in. */
watch([() => authStore.isAuthenticated, isAppOpen], ([isAuthenticated], [, wasAppOpen]) => {
    if (isAuthenticated && !wasAppOpen && !isSomeoneSigningIn.value) {
        void openRequestedPage();
    }
});
</script>
