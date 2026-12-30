<template>
    <AppAuthFormLayout
        :title="t('programsInvite.acceptTitle')"
        :subtitle="t('programsInvite.acceptSubtitle')"
        :error-message="shownError"
    >
        <AppLoadFailureNotice
            v-if="loadError !== null"
            :error="loadError"
            :fallback="t('programsInvite.loadFailed')"
            :is-retrying="isLoading"
            @retry="load"
        />

        <div v-else-if="isLoading" class="row justify-center p-6">
            <q-spinner color="primary" size="40px" />
        </div>

        <template v-else-if="preview !== null && preview.valid">
            <q-list bordered separator class="rounded-borders mb-4 wrap-anywhere">
                <q-item>
                    <q-item-section>
                        <q-item-label caption>{{
                            t("programsInvite.programLabel")
                        }}</q-item-label>
                        <q-item-label>{{ preview.programName }}</q-item-label>
                    </q-item-section>
                </q-item>
                <q-item>
                    <q-item-section>
                        <q-item-label caption>{{
                            t("programsInvite.invitedEmailLabel")
                        }}</q-item-label>
                        <q-item-label>{{ preview.email }}</q-item-label>
                    </q-item-section>
                </q-item>
            </q-list>

            <AppAlertBanner v-if="wrongAccount" variant="warning" class="mb-4">
                {{ t("programsInvite.wrongAccount") }}
                <div class="mt-2">
                    <q-btn
                        color="primary"
                        outline
                        :label="t('programsInvite.signOut')"
                        :loading="isSigningOut"
                        @click="signOut"
                    />
                </div>
            </AppAlertBanner>

            <AppForm has-changes="not-asked"
                v-else-if="!authStore.isAuthenticated"
                class="column gap-4"
                @submit="acceptAsGuest"
            >
                <div class="text-subtitle2">
                    {{ t("programsInvite.createAccountTitle") }}
                </div>
                <q-input
                    v-model="guestName"
                    outlined
                    dense
                    :label="t('programsInvite.yourName')"
                    :disable="isSubmitting"
                    :rules="[
                        (val) => (val && cleanText(String(val)) !== '') || t('programsInvite.fieldRequired'),
                        maxLengthRule(NAME_MAX_LENGTH, t),
                    ]"
                    lazy-rules
                />
                <q-input
                    v-model="guestPassword"
                    type="password"
                    outlined
                    dense
                    autocomplete="new-password"
                    :label="t('programsInvite.password')"
                    :disable="isSubmitting"
                    :rules="[(val) => (val && String(val).length > 0) || t('programsInvite.fieldRequired')]"
                    lazy-rules
                />
                <q-input
                    v-model="guestPasswordConfirmation"
                    type="password"
                    outlined
                    dense
                    autocomplete="new-password"
                    :label="t('programsInvite.confirmPassword')"
                    :disable="isSubmitting"
                    :rules="[(val) => (val && String(val).length > 0) || t('programsInvite.fieldRequired')]"
                    lazy-rules
                />
                <AppSubmitButton
                    class="full-width"
                    :label="t('programsInvite.acceptButton')"
                />
            </AppForm>

            <AppForm v-else has-changes="not-asked" class="column gap-4" @submit="acceptAuthenticated">
                <AppSubmitButton
                    class="full-width"
                    :label="t('programsInvite.acceptButton')"
                />
            </AppForm>

            <div class="text-center mt-4">
                <router-link
                    class="text-primary"
                    :to="{ name: 'login', query: { redirect: route.fullPath } }"
                >
                    {{ t("programsInvite.goToSignIn") }}
                </router-link>
            </div>
        </template>
    </AppAuthFormLayout>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import AppAuthFormLayout from "../components/ui/AppAuthFormLayout.vue";
import AppAlertBanner from "../components/ui/AppAlertBanner.vue";
import AppForm from "../components/ui/AppForm.vue";
import AppSubmitButton from "../components/ui/AppSubmitButton.vue";
import AppLoadFailureNotice from "../components/molecules/AppLoadFailureNotice.vue";
import { useServerLoad } from "../composables/useServerLoad";
import { useSentence } from "../composables/useSentence";
import { useSignOut } from "../composables/useSignOut";
import { cleanText } from "../utilities/clean-text";
import { describeError } from "../utilities/describe-error";
import { useAuthStore } from "../store/auth.store";
import { maxLengthRule } from "../validation/text-length";
import { NAME_MAX_LENGTH } from "../validation/zod-fields";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import {
    acceptProgramInvitation,
    fetchProgramInvitation,
    type InvitedAccount,
    type ProgramInvitationPreview,
} from "../models/programs/program-invitations.api";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const powersync = getAppPowerSyncContext();
const { isSigningOut, signOut } = useSignOut(loadPreview);

const errorMessage = useSentence();
const isSubmitting = ref(false);

const guestName = ref("");
const guestPassword = ref("");
const guestPasswordConfirmation = ref("");

const token = computed(() => String(route.params.token ?? "").trim());

const {
    data: preview,
    error: loadError,
    isLoading,
    load,
    reset,
} = useServerLoad(fetchPreview);

/** What failed last, else why the link does not work. */
const shownError = computed(() => {
    if (errorMessage.value.length === 0 && preview.value?.valid === false) {
        return reasonToMessage(preview.value.reason);
    }

    return errorMessage.value;
});

const wrongAccount = computed(() => {
    if (preview.value === null || !preview.value.valid) {
        return false;
    }
    if (!authStore.isAuthenticated || authStore.user === null) {
        return false;
    }
    return (
        String(authStore.user.email).toLowerCase() !==
        preview.value.email.toLowerCase()
    );
});

function reasonToMessage(reason: string): string {
    if (reason === "expired") {
        return t("programsInvite.expiredInvite");
    }
    if (reason === "accepted") {
        return t("programsInvite.acceptedInvite");
    }
    if (reason === "revoked") {
        return t("programsInvite.revokedInvite");
    }
    return t("programsInvite.invalidInvite");
}

async function loadPreview(): Promise<void> {
    errorMessage.value = "";
    reset();
    await load();
}

async function fetchPreview(): Promise<ProgramInvitationPreview> {
    if (token.value.length !== 64) {
        return { valid: false, reason: "invalid" };
    }

    const invitation = await fetchProgramInvitation(token.value);

    if (authStore.offlineOwnerId !== null) {
        // The app started without the server: whether to create an account depends on who is signed in.
        await authStore.revalidateAfterReconnect();
    }

    return invitation;
}

async function accept(account?: InvitedAccount): Promise<void> {
    errorMessage.value = "";
    isSubmitting.value = true;

    try {
        await acceptProgramInvitation(token.value, account);
        await authStore.refreshSession({ markInitialized: true });
        await powersync.teardownAppPowerSync();
        await router.replace({ name: "programs.list" });
    } catch (error) {
        errorMessage.value = () => describeError(error, t("programsInvite.acceptFailed"));
    } finally {
        isSubmitting.value = false;
    }
}

function acceptAuthenticated(): Promise<void> {
    return accept();
}

function acceptAsGuest(): Promise<void> {
    return accept({
        name: cleanText(guestName.value),
        password: guestPassword.value,
        passwordConfirmation: guestPasswordConfirmation.value,
    });
}

onMounted(() => {
    void loadPreview();
});

watch(token, () => {
    void loadPreview();
});
</script>
