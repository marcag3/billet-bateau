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
            <q-list bordered separator class="rounded-borders mb-4">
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

            <q-form
                v-else-if="!authStore.isAuthenticated"
                greedy
                class="column gap-4"
                @submit.prevent="acceptAsGuest"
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
                        (val) => (val && String(val).trim().length > 0) || t('programsInvite.fieldRequired'),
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
                <q-btn
                    type="submit"
                    color="primary"
                    class="full-width"
                    :loading="isSubmitting"
                    :disable="isSubmitting"
                    :label="t('programsInvite.acceptButton')"
                />
            </q-form>

            <q-form v-else class="column gap-4" @submit.prevent="acceptAuthenticated">
                <q-btn
                    type="submit"
                    color="primary"
                    class="full-width"
                    :loading="isSubmitting"
                    :disable="isSubmitting"
                    :label="t('programsInvite.acceptButton')"
                />
            </q-form>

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
import {
    accept as inviteAccept,
    show as invitePreview,
} from "../actions/App/Http/Controllers/Auth/ProgramInvitationAcceptController";
import AppAuthFormLayout from "../components/ui/AppAuthFormLayout.vue";
import AppAlertBanner from "../components/ui/AppAlertBanner.vue";
import AppLoadFailureNotice from "../components/molecules/AppLoadFailureNotice.vue";
import { useServerLoad } from "../composables/useServerLoad";
import { useSignOut } from "../composables/useSignOut";
import { describeError } from "../utilities/describe-error";
import { useAuthStore } from "../store/auth.store";
import { maxLengthRule } from "../validation/text-length";
import { NAME_MAX_LENGTH } from "../validation/zod-fields";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import {
    buildJsonHeaders,
    ensureCsrfCookie,
    fetchWith419Retry,
    getCsrfHeaders,
    JsonRequestError,
    parseJsonPayload,
    requestJson,
    ServerUnreachableError,
} from "../services/http.client";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const powersync = getAppPowerSyncContext();
const { isSigningOut, signOut } = useSignOut(loadPreview);

const errorMessage = ref("");
const isSubmitting = ref(false);

const guestName = ref("");
const guestPassword = ref("");
const guestPasswordConfirmation = ref("");

const token = computed(() => String(route.params.token ?? "").trim());

type InvitePreview =
    | { valid: true; programName: string; email: string }
    | { valid: false; reason: string };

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

async function fetchPreview(): Promise<InvitePreview> {
    const tkn = token.value;
    if (tkn.length !== 64) {
        return { valid: false, reason: "invalid" };
    }

    const payload = (await requestJson(invitePreview.url(tkn), {
        headers: { "Cache-Control": "no-cache" },
    })) as {
        valid?: unknown;
        reason?: unknown;
        data?: { program_name?: unknown; email?: unknown };
    };

    if (payload.valid === undefined) {
        // The login page of a Wi-Fi network answers 200 to everything.
        throw new ServerUnreachableError(invitePreview.url(tkn));
    }

    if (authStore.offlineOwnerId !== null) {
        // The app started without the server: whether to create an account depends on who is signed in.
        await authStore.revalidateAfterReconnect();
    }

    if (!payload.valid) {
        return { valid: false, reason: String(payload.reason ?? "invalid") };
    }

    return {
        valid: true,
        programName: String(payload.data?.program_name ?? ""),
        email: String(payload.data?.email ?? ""),
    };
}

function firstValidationMessage(
    payload: Record<string, unknown>,
): string | null {
    const errors = payload.errors as Record<string, string[] | undefined> | undefined;
    if (!errors) {
        return null;
    }
    for (const messages of Object.values(errors)) {
        if (Array.isArray(messages) && messages.length > 0) {
            return String(messages[0]);
        }
    }
    return null;
}

async function finishInviteAccept(): Promise<void> {
    await authStore.refreshSession({
        markInitialized: true,
        silent: true,
    });
    await powersync.teardownAppPowerSync();
    await router.replace({ name: "programs.list" });
}

async function acceptAuthenticated() {
    const tkn = token.value;
    if (tkn.length !== 64 || preview.value === null || !preview.value.valid) {
        return;
    }

    errorMessage.value = "";
    isSubmitting.value = true;

    try {
        await ensureCsrfCookie();
        const response = await fetchWith419Retry(inviteAccept.url(tkn), {
            method: "POST",
            headers: buildJsonHeaders(
                {
                    "Content-Type": "application/json",
                    Accept: "application/json",
                    ...getCsrfHeaders(),
                },
                { includeRequestedWith: true },
            ),
            body: JSON.stringify({}),
        });

        const payload = await parseJsonPayload(response);

        if (!response.ok) {
            throw new JsonRequestError(
                firstValidationMessage(payload) ??
                    String(payload.message ?? t("programsInvite.acceptFailed")),
                response.status,
            );
        }

        await finishInviteAccept();
    } catch (error) {
        errorMessage.value = describeError(error, t("programsInvite.acceptFailed"));
    } finally {
        isSubmitting.value = false;
    }
}

async function acceptAsGuest() {
    const tkn = token.value;
    if (tkn.length !== 64 || preview.value === null || !preview.value.valid) {
        return;
    }

    errorMessage.value = "";
    isSubmitting.value = true;

    try {
        await ensureCsrfCookie();
        const response = await fetchWith419Retry(inviteAccept.url(tkn), {
            method: "POST",
            headers: buildJsonHeaders(
                {
                    "Content-Type": "application/json",
                    Accept: "application/json",
                    ...getCsrfHeaders(),
                },
                { includeRequestedWith: true },
            ),
            body: JSON.stringify({
                name: guestName.value.trim(),
                password: guestPassword.value,
                password_confirmation: guestPasswordConfirmation.value,
            }),
        });

        const payload = await parseJsonPayload(response);

        if (!response.ok) {
            throw new JsonRequestError(
                firstValidationMessage(payload) ??
                    String(payload.message ?? t("programsInvite.acceptFailed")),
                response.status,
            );
        }

        await finishInviteAccept();
    } catch (error) {
        errorMessage.value = describeError(error, t("programsInvite.acceptFailed"));
    } finally {
        isSubmitting.value = false;
    }
}

onMounted(() => {
    void loadPreview();
});

watch(token, () => {
    void loadPreview();
});
</script>
