<template>
    <q-page class="p-4">
        <AppPageHeader :title="t('programsEdit.title')" />

        <AppAlertBanner v-if="showNotFound" variant="error">
            {{ t("programsEdit.notFound") }}
            <div class="mt-2">
                <q-btn color="primary" outline :label="t('programsEdit.backToList')" :to="{ name: 'programs.list' }" />
            </div>
        </AppAlertBanner>

        <AppCardSection v-else :label="t('programsCreate.formSection')">
            <AppAlertBanner v-if="errorMessage.length > 0" variant="error">
                {{ errorMessage }}
            </AppAlertBanner>

            <AppProgramForm
                mode="edit"
                :program-id="programId"
                :seed="formSeed"
                :booking-question-seed="bookingQuestionSeed"
                :existing-banner-url="currentProgramBannerUrl"
                :disabled="showNotFound"
                :submit-fn="onUpdateProgram"
                @submitted="onProgramUpdated"
                @banner-uploaded="onBannerUploaded"
            >
                <template #actions="{ isSubmitting: formSubmitting, fieldsDisabled }">
                    <div class="row gap-2">
                        <q-btn
                            color="primary"
                            type="submit"
                            :loading="formSubmitting"
                            :disable="fieldsDisabled || showNotFound || isDeleting"
                            :label="t('programsEdit.submit')"
                        />
                        <q-btn
                            v-if="canDelete"
                            flat
                            color="negative"
                            icon="delete"
                            :label="t('programsEdit.delete')"
                            :disable="formSubmitting || fieldsDisabled || showNotFound || isDeleting"
                            @click="confirmDelete"
                        />
                    </div>
                </template>
            </AppProgramForm>
        </AppCardSection>
    </q-page>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { useQuasar } from "quasar";
import { computed, ref, watch } from "vue";
import type { ProgramEditFormValues } from "../models/programs/programs.validation";
import {
    programToFormValues,
    toProgramDraftPatch,
} from "../models/programs/program-form";
import type { ProgramFormSubmitPayload } from "../models/programs/program-form";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { describeError } from "../utilities/describe-error";
import { programBannerPreviewUrlFromObjectKey } from "../utilities/program-banner-url";
import { parseProgramBookingQuestions } from "../utilities/program-booking-questions";
import AppPageHeader from "../components/ui/AppPageHeader.vue";
import AppAlertBanner from "../components/ui/AppAlertBanner.vue";
import AppCardSection from "../components/ui/AppCardSection.vue";
import AppProgramForm from "../components/molecules/AppProgramForm.vue";
import { useCanDeleteProgram } from "../composables/useCanDeleteProgram";
import { useConfirmDialog } from "../composables/useConfirmDialog";
import { useNotifyErrorFromCatch } from "../composables/useNotifyErrorFromCatch";
import { useProgram } from "../composables/useProgram";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const $q = useQuasar();
const { confirm } = useConfirmDialog();
const { notifyError } = useNotifyErrorFromCatch();
const powersync = getAppPowerSyncContext();
const programsCollection = powersync.collections.programs;
const programId = computed(() => String(route.params.programId ?? "").trim());

const currentProgram = useProgram(programId);
const canDelete = useCanDeleteProgram(programId);

const errorMessage = ref("");

const isDeleting = ref(false);

const hasBootstrapped = powersync.hasBootstrappedCollection;

const showNotFound = computed(() => {
    if (!hasBootstrapped.value) {
        return false;
    }
    const id = programId.value;
    if (id.length === 0) {
        return true;
    }
    return currentProgram.value == null;
});

const currentProgramBannerUrlRemote = ref("");
const currentProgramBannerUrlFromReplica = computed(() => {
    const p = currentProgram.value;
    if (p == null) {
        return "";
    }
    return programBannerPreviewUrlFromObjectKey(p.banner_object_key);
});
const currentProgramBannerUrl = computed(() => {
    const remoteUrl = currentProgramBannerUrlRemote.value;
    if (remoteUrl.length > 0) {
        return remoteUrl;
    }
    return currentProgramBannerUrlFromReplica.value;
});

const formSeed = computed((): ProgramEditFormValues | null => {
    const p = currentProgram.value;
    if (p == null) {
        return null;
    }
    return programToFormValues(p);
});

const bookingQuestionSeed = computed((): string[] | null => {
    const p = currentProgram.value;
    if (p == null) {
        return null;
    }
    const parsed = parseProgramBookingQuestions(p.booking_questions);
    return parsed.length > 0 ? parsed : [""];
});

watch(programId, () => {
    currentProgramBannerUrlRemote.value = "";
});

function onBannerUploaded(publicUrl: string): void {
    currentProgramBannerUrlRemote.value = publicUrl;
}

async function onUpdateProgram({
    values,
    bookingQuestions,
}: ProgramFormSubmitPayload): Promise<string> {
    errorMessage.value = "";

    const id = programId.value;
    if (id.length === 0 || showNotFound.value) {
        throw new Error(t("programsEdit.notFound"));
    }

    try {
        const col = programsCollection.value;
        if (!col) {
            throw new Error("Programs collection is not ready.");
        }

        const formValues = values as ProgramEditFormValues;
        const patch = toProgramDraftPatch(formValues, bookingQuestions);

        await col.update(id, (draft) => {
            Object.assign(draft, patch);
        }).isPersisted.promise;

        void powersync.refreshOutboxSnapshot();

        return id;
    } catch (error) {
        errorMessage.value = describeError(error, t("programsEdit.errorGeneric"));
        throw error;
    }
}

function onProgramUpdated(): void {
    $q.notify({ type: "positive", message: t("programsEdit.success") });
}

function confirmDelete(): void {
    const program = currentProgram.value;
    if (program == null) {
        return;
    }

    confirm({
        title: t("programsEdit.deleteConfirmTitle"),
        message: t("programsEdit.deleteConfirmMessage", {
            name: String(program.name ?? ""),
        }),
        okLabel: t("common.delete"),
        cancelLabel: t("common.keep"),
        isDestructive: true,
        onOk: async () => {
            const id = programId.value;
            if (id.length === 0) {
                return;
            }

            isDeleting.value = true;
            try {
                const col = programsCollection.value;
                if (!col) {
                    throw new Error("Programs collection is not ready.");
                }

                await col.delete(id).isPersisted.promise;
                void powersync.refreshOutboxSnapshot();

                $q.notify({
                    type: "positive",
                    message: t("programsEdit.deleted"),
                });
                await router.push({ name: "programs.list" });
            } catch (error) {
                notifyError(error, t("programsEdit.errorGeneric"));
            } finally {
                isDeleting.value = false;
            }
        },
    });
}
</script>
