<template>
    <q-page class="p-4">
        <AppPageHeader :title="t('programsMembers.title')" />

        <AppAlertBanner
            v-if="hasBootstrapped && isRoleReady && !isOwner"
            variant="info"
        >
            {{ t("programsMembers.notOwner") }}
        </AppAlertBanner>

        <AppLoadFailureNotice
            v-if="isOwner && loadError !== null"
            :error="loadError"
            :fallback="t('programsMembers.loadFailed')"
            :stale-message="membership !== null ? t('programsMembers.listMayBeOutdated') : ''"
            :is-retrying="isLoading"
            @retry="load"
        />

        <q-spinner
            v-else-if="isRoleReady ? isOwner && membership === null : !hasFailedList('program_user')"
            color="primary"
            size="42px"
        />

        <template v-if="isOwner && membership !== null">

            <AppCardSection
                :label="t('programsMembers.inviteSectionTitle')"
                class="mt-4"
            >
                <p class="text-body2 text-grey-9">
                    {{ t("programsMembers.inviteSectionSubtitle") }}
                </p>
                <AppForm :has-changes="hasTypedInvitation" class="column gap-4" @submit="onInviteSubmit">
                    <AppAlertBanner v-if="inviteError.length > 0" variant="error">
                        {{ inviteError }}
                    </AppAlertBanner>
                    <AppAlertBanner v-if="inviteSuccess" variant="info">
                        {{ t("programsInvite.inviteSent") }}
                    </AppAlertBanner>
                    <q-input
                        v-model="inviteEmail"
                        v-bind="inviteEmailProps"
                        type="email"
                        outlined
                        :label="t('programsInvite.emailLabel')"
                        hide-bottom-space
                        :disable="isInviting"
                        autocomplete="off"
                    />
                    <AppSubmitButton
                        class="self-start"
                        :label="t('programsInvite.sendInvite')"
                    />
                </AppForm>
            </AppCardSection>

            <AppCardSection
                :label="t('programsMembers.pendingSectionTitle')"
                class="mt-6"
            >
                <AppEntityList>
                    <AppEmptyListRow
                        :rows="loadError === null ? membership.pending_invitations : null"
                        :message="t('programsMembers.pendingEmpty')"
                    />
                    <q-item
                        v-for="invitation in membership.pending_invitations"
                        :key="invitation.id"
                    >
                        <q-item-section>
                            <div
                                class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                            >
                                <div class="min-w-0">
                                    <q-item-label class="text-h6 break-all">{{
                                        invitation.email
                                    }}</q-item-label>
                                    <q-item-label caption>
                                        {{
                                            t("programsMembers.expiresLabel", {
                                                date: formatDateTime(
                                                    invitation.expires_at,
                                                ),
                                            })
                                        }}
                                    </q-item-label>
                                </div>
                                <q-btn
                                    flat
                                    dense
                                    color="negative"
                                    class="w-full shrink-0 sm:w-auto"
                                    :label="t('programsMembers.revokeInvite')"
                                    :aria-label="
                                        t('common.actionNamed', {
                                            action: t('programsMembers.revokeInvite'),
                                            name: invitation.email,
                                        })
                                    "
                                    :disable="
                                        isLoading || actionUserId.length > 0
                                    "
                                    @click="
                                        () => confirmRevokeInvite(invitation)
                                    "
                                />
                            </div>
                        </q-item-section>
                    </q-item>
                </AppEntityList>
            </AppCardSection>

            <AppCardSection
                :label="t('programsMembers.membersSectionTitle')"
                class="mt-6"
            >
                <AppEntityList>
                    <AppEmptyListRow
                        :rows="loadError === null ? membership.members : null"
                        :message="t('programsMembers.membersEmpty')"
                    />
                    <q-item
                        v-for="member in membership.members"
                        :key="member.user_id"
                    >
                        <q-item-section>
                            <div
                                class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
                            >
                                <div class="min-w-0 flex-grow">
                                    <q-item-label class="text-h6 break-words">{{
                                        member.name
                                    }}</q-item-label>
                                    <q-item-label caption class="break-all">{{
                                        member.email
                                    }}</q-item-label>
                                </div>
                                <div
                                    class="flex flex-col gap-2 shrink-0 sm:items-end"
                                >
                                    <q-badge
                                        class="self-start sm:self-end"
                                        :color="
                                            member.role === 'owner'
                                                ? 'primary'
                                                : 'grey-7'
                                        "
                                        :label="roleLabel(member.role)"
                                    />
                                    <template v-if="member.role === 'admin'">
                                        <q-btn
                                            color="primary"
                                            outline
                                            dense
                                            class="w-full sm:w-auto"
                                            :label="
                                                t(
                                                    'programsMembers.transferOwnership',
                                                )
                                            "
                                            :aria-label="
                                                t('common.actionNamed', {
                                                    action: t('programsMembers.transferOwnership'),
                                                    name: member.name,
                                                })
                                            "
                                            :loading="
                                                actionUserId ===
                                                    member.user_id &&
                                                actionType === 'transfer'
                                            "
                                            :disable="
                                                isLoading ||
                                                (actionUserId.length > 0 &&
                                                    actionUserId !==
                                                        member.user_id)
                                            "
                                            @click="
                                                () => confirmTransfer(member)
                                            "
                                        />
                                        <q-btn
                                            flat
                                            dense
                                            color="negative"
                                            class="w-full sm:w-auto"
                                            :label="
                                                t(
                                                    'programsMembers.removeAccess',
                                                )
                                            "
                                            :aria-label="
                                                t('common.actionNamed', {
                                                    action: t('programsMembers.removeAccess'),
                                                    name: member.name,
                                                })
                                            "
                                            :loading="
                                                actionUserId ===
                                                    member.user_id &&
                                                actionType === 'remove'
                                            "
                                            :disable="
                                                isLoading ||
                                                (actionUserId.length > 0 &&
                                                    actionUserId !==
                                                        member.user_id)
                                            "
                                            @click="() => confirmRemove(member)"
                                        />
                                    </template>
                                </div>
                            </div>
                        </q-item-section>
                    </q-item>
                </AppEntityList>
            </AppCardSection>
        </template>
    </q-page>
</template>

<script setup lang="ts">
import { useForm } from "vee-validate";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useCurrentProgramMembershipRole } from "../composables/useCurrentProgramMembershipRole";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { hasFailedList } from "../powersync/given-up-lists";
import AppLoadFailureNotice from "../components/molecules/AppLoadFailureNotice.vue";
import AppForm from "../components/ui/AppForm.vue";
import AppPageHeader from "../components/ui/AppPageHeader.vue";
import AppAlertBanner from "../components/ui/AppAlertBanner.vue";
import AppCardSection from "../components/ui/AppCardSection.vue";
import AppEntityList from "../components/ui/AppEntityList.vue";
import AppEmptyListRow from "../components/ui/AppEmptyListRow.vue";
import AppSubmitButton from "../components/ui/AppSubmitButton.vue";
import { sendProgramAdminInvitation } from "../models/programs/program-invitations.api";
import {
    fetchProgramMembership,
    removeProgramMember,
    revokeProgramInvitation,
    transferProgramOwnership,
    type ProgramMember,
    type ProgramPendingInvitation,
} from "../models/programs/program-membership.api";
import { useConfirmDialog } from "../composables/useConfirmDialog";
import { useFormBaseline } from "../composables/useFormBaseline";
import { useNotifyAsyncAction } from "../composables/useNotifyAsyncAction";
import { useNotifyErrorFromCatch } from "../composables/useNotifyErrorFromCatch";
import { useSentence } from "../composables/useSentence";
import { useServerLoad } from "../composables/useServerLoad";
import { leaveWithoutAsking } from "../composables/useUnsavedChanges";
import { describeError } from "../utilities/describe-error";
import { createForgotPasswordFormSchema, type ForgotPasswordFormValues } from "../models/auth.validation";
import { createQuasarFieldBinder } from "../validation/quasar-vee-fields";

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const { confirm } = useConfirmDialog();
const { notifyDone } = useNotifyAsyncAction();
const { notifyError } = useNotifyErrorFromCatch();
const powersync = getAppPowerSyncContext();
const programId = computed(() => String(route.params.programId ?? "").trim());
const hasBootstrapped = powersync.hasBootstrappedCollection;

const { isOwner, isReady: isRoleReady } = useCurrentProgramMembershipRole(programId);

const {
    data: membership,
    error: loadError,
    isLoading,
    load,
    reset,
} = useServerLoad(() => fetchProgramMembership(programId.value));

const {
    handleSubmit,
    defineField,
    isSubmitting: isInviting,
    resetForm,
} = useForm<ForgotPasswordFormValues>({
    validationSchema: computed(() => createForgotPasswordFormSchema(t)),
    initialValues: { email: "" },
});
const [inviteEmail, inviteEmailProps] = createQuasarFieldBinder(defineField)("email");
const { hasChanges: hasTypedInvitation } = useFormBaseline(() => inviteEmail.value);
const inviteError = useSentence();
const inviteSuccess = ref(false);

const actionUserId = ref("");
const actionType = ref<"remove" | "transfer" | "">("");

function formatDateTime(iso: string): string {
    // eslint-disable-next-line no-restricted-syntax -- An invitation expires at one moment, which the reader compares with their own clock.
    return new Date(iso).toLocaleString(locale.value);
}

function roleLabel(role: string): string {
    if (role === "owner") {
        return t("programsMembers.roleOwner");
    }
    return t("programsMembers.roleAdmin");
}

watch(
    [programId, isOwner, hasBootstrapped],
    () => {
        inviteSuccess.value = false;
        inviteError.value = "";
        reset();
        if (hasBootstrapped.value && isOwner.value && programId.value.length > 0) {
            void load();
        }
    },
    { immediate: true },
);

function onDocumentVisibilityChange(): void {
    if (
        document.visibilityState === "visible" &&
        membership.value !== null &&
        !isLoading.value
    ) {
        void load();
    }
}

onMounted(() => {
    document.addEventListener("visibilitychange", onDocumentVisibilityChange);
});

onUnmounted(() => {
    document.removeEventListener("visibilitychange", onDocumentVisibilityChange);
});

async function onInviteSubmit(event?: Event): Promise<void> {
    inviteError.value = "";
    inviteSuccess.value = false;
    await invite(event);
}

const invite = handleSubmit(async ({ email }) => {
    try {
        await sendProgramAdminInvitation(programId.value, email);
        inviteSuccess.value = true;
        resetForm();
        await load();
    } catch (error) {
        inviteError.value = () => describeError(error, t("programsInvite.sendFailed"));
    }
});

/** Right away: the network may drop before the list is loaded again. */
function forget({ userId = "", invitationId = "" }): void {
    if (membership.value === null) {
        return;
    }

    membership.value = {
        members: membership.value.members.filter(
            (member) => member.user_id !== userId,
        ),
        pending_invitations: membership.value.pending_invitations.filter(
            (invitation) => invitation.id !== invitationId,
        ),
    };
}

function confirmRevokeInvite(invitation: ProgramPendingInvitation): void {
    confirm({
        title: t("programsMembers.revokeInviteConfirmTitle"),
        message: t("programsMembers.revokeInviteConfirmMessage", {
            email: invitation.email,
        }),
        okLabel: t("programsMembers.revokeInvite"),
        cancelLabel: t("common.keep"),
        isDestructive: true,
        onOk: async () => {
            const id = programId.value;
            if (id.length === 0) {
                return;
            }
            try {
                await revokeProgramInvitation(id, invitation.id);
                forget({ invitationId: invitation.id });
                notifyDone(t("programsMembers.revokeInviteSuccess"));
                await load();
            } catch (error) {
                notifyError(error, t("programsMembers.revokeInviteFailed"));
            }
        },
    });
}

function confirmRemove(member: ProgramMember): void {
    confirm({
        title: t("programsMembers.removeConfirmTitle"),
        message: t("programsMembers.removeConfirmMessage", {
            name: member.name,
        }),
        okLabel: t("programsMembers.removeAccess"),
        cancelLabel: t("common.keep"),
        isDestructive: true,
        onOk: async () => {
            const id = programId.value;
            if (id.length === 0) {
                return;
            }
            actionUserId.value = member.user_id;
            actionType.value = "remove";
            try {
                await removeProgramMember(id, member.user_id);
                forget({ userId: member.user_id });
                notifyDone(t("programsMembers.removeSuccess"));
                await load();
            } catch (error) {
                notifyError(error, t("programsMembers.removeFailed"));
            } finally {
                actionUserId.value = "";
                actionType.value = "";
            }
        },
    });
}

function confirmTransfer(member: ProgramMember): void {
    confirm({
        title: t("programsMembers.transferConfirmTitle"),
        message: t("programsMembers.transferConfirmMessage", {
            name: member.name,
        }),
        okLabel: t("programsMembers.transferOwnership"),
        cancelLabel: t("programsMembers.stayOwner"),
        isDestructive: true,
        onOk: async () => {
            const id = programId.value;
            if (id.length === 0) {
                return;
            }
            actionUserId.value = member.user_id;
            actionType.value = "transfer";
            try {
                await transferProgramOwnership(id, member.user_id);
                notifyDone(t("programsMembers.transferSuccess"));
                // An invitation that was being typed is only for the owner to send.
                await leaveWithoutAsking(() =>
                    router.push({ name: "programs.edit", params: { programId: id } }),
                );
            } catch (error) {
                notifyError(error, t("programsMembers.transferFailed"));
            } finally {
                actionUserId.value = "";
                actionType.value = "";
            }
        },
    });
}
</script>
