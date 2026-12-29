<template>
    <AppAuthFormLayout
        :title="t('confirmEmail.title')"
        :error-message="errorMessage"
    >
        <AppLoadFailureNotice
            v-if="authStore.user === null && sessionCheck.error.value !== null"
            :error="sessionCheck.error.value"
            :fallback="t('auth.unableVerifySession')"
            :is-retrying="sessionCheck.isLoading.value"
            @retry="sessionCheck.load"
        />

        <div v-else-if="authStore.user === null" class="row justify-center p-6">
            <q-spinner color="primary" size="40px" />
        </div>

        <div v-else-if="isDone" class="column gap-4">
            <p class="mb-0! wrap-anywhere" role="status">
                {{ t('confirmEmail.done', { email: authStore.user.email }) }}
            </p>
            <q-btn
                color="primary"
                class="full-width"
                :label="t('confirmEmail.openApp')"
                :to="{ name: 'programs.list' }"
            />
        </div>

        <q-btn
            v-else-if="isRefused"
            color="primary"
            class="full-width"
            :label="t('confirmEmail.openProfile')"
            :to="{ name: 'profile' }"
        />

        <div v-else-if="pendingEmail !== null" class="column gap-4">
            <p class="mb-0! wrap-anywhere">
                {{ t('confirmEmail.explanation', { newEmail: pendingEmail, email: authStore.user.email }) }}
            </p>
            <q-btn
                color="primary"
                no-caps
                class="full-width"
                :label="t('confirmEmail.confirm')"
                :loading="isSubmitting"
                @click="confirm"
            />
        </div>

        <div v-else class="column gap-4">
            <p class="mb-0! wrap-anywhere">
                {{ t('confirmEmail.nothingWaiting', { email: authStore.user.email }) }}
            </p>
            <q-btn
                color="primary"
                class="full-width"
                :label="t('confirmEmail.openProfile')"
                :to="{ name: 'profile' }"
            />
            <q-btn
                outline
                color="primary"
                class="full-width"
                :label="t('confirmEmail.switchAccount')"
                :loading="isSigningOut"
                @click="signOut"
            />
        </div>
    </AppAuthFormLayout>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import AppLoadFailureNotice from '../components/molecules/AppLoadFailureNotice.vue';
import AppAuthFormLayout from '../components/ui/AppAuthFormLayout.vue';
import { usePageLayout } from '../composables/usePageLayout';
import { useSentence } from '../composables/useSentence';
import { useServerLoad } from '../composables/useServerLoad';
import { useSignOut } from '../composables/useSignOut';
import { confirmEmailChange } from '../models/profile.api';
import { JsonRequestError } from '../services/http.client';
import { useAuthStore } from '../store/auth.store';
import { describeError } from '../utilities/describe-error';

/**
 * Landing page of the link sent to the new address of an account. Opening it changes nothing: mail filters
 * open links on their own, so the address changes when the person presses the button.
 */
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const { isSigningOut, signOut } = useSignOut(() =>
    router.replace({ name: 'login', query: { redirect: route.fullPath } }),
);

usePageLayout({ documentTitleKey: 'confirmEmail.title' });

const confirmedUserId = ref<string | null>(null);
/** Someone else may have signed in since, from another tab: it is not about their address. */
const isDone = computed(() => authStore.user?.id === confirmedUserId.value);
/** The server answered that this link will never work. */
const isRefused = ref(false);
const isSubmitting = ref(false);
const errorMessage = useSentence();
const pendingEmail = computed(() => authStore.user?.pending_email ?? null);

/** After a start without the server, the app does not know the addresses of the account. */
const sessionCheck = useServerLoad(() => authStore.verifySession());
if (authStore.user === null) {
    void sessionCheck.load();
}

async function confirm(): Promise<void> {
    errorMessage.value = '';
    isSubmitting.value = true;

    try {
        const account = await confirmEmailChange(String(route.params.token));
        authStore.updateAccount(account);
        confirmedUserId.value = account.id;
    } catch (error) {
        isRefused.value = error instanceof JsonRequestError && error.status === 422;
        errorMessage.value = () => describeError(error, t('confirmEmail.failed'));
    } finally {
        isSubmitting.value = false;
    }
}
</script>
