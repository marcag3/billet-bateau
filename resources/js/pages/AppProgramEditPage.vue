<template>
    <q-page class="p-4">
        <AppPageHeader :title="t('programsEdit.title')" />

        <AppAlertBanner v-if="showNotFound" variant="error">
            {{ t("programsEdit.notFound") }}
            <div class="mt-2">
                <q-btn color="primary" outline :label="t('programsEdit.backToList')" :to="{ name: 'programs.list' }" />
            </div>
        </AppAlertBanner>

        <AppCardSection v-else-if="currentProgram" :label="t('programsCreate.formSection')">
            <AppAlertBanner v-if="errorMessage.length > 0" variant="error">
                {{ errorMessage }}
            </AppAlertBanner>

            <AppProgramForm
                mode="edit"
                :program-id="programId"
                :seed="formSeed"
                :booking-question-seed="bookingQuestionSeed"
                :existing-banner-url="currentProgramBannerUrl"
                :submit-fn="onUpdateProgram"
                @banner-uploaded="onBannerUploaded"
            >
                <template #actions="{ isSubmitting: formSubmitting, fieldsDisabled }">
                    <div class="row gap-2">
                        <AppSubmitButton
                            :disable="isDeleting"
                            :label="t('programsEdit.submit')"
                        />
                        <q-btn
                            v-if="canDelete"
                            flat
                            color="negative"
                            icon="delete"
                            :label="t('programsEdit.delete')"
                            :loading="isCheckingDeletion"
                            :disable="formSubmitting || fieldsDisabled || isDeleting"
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
import { computed, ref, watch } from "vue";
import type { ProgramEditFormValues } from "../models/programs/programs.validation";
import {
    programToFormValues,
    PROGRAM_COLUMNS,
} from "../models/programs/program-form";
import type { ProgramFormSubmitPayload } from "../models/programs/program-form";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { writeLocally } from "../powersync/local-writes";
import { applyChanges, type FormChanges } from "../utilities/form-changes";
import { describeError } from "../utilities/describe-error";
import { withControlDayView } from "../utilities/control-context-route";
import { programBannerPreviewUrlFromObjectKey } from "../utilities/program-banner-url";
import { parseProgramBookingQuestions } from "../utilities/program-booking-questions";
import AppPageHeader from "../components/ui/AppPageHeader.vue";
import AppAlertBanner from "../components/ui/AppAlertBanner.vue";
import AppCardSection from "../components/ui/AppCardSection.vue";
import AppSubmitButton from "../components/ui/AppSubmitButton.vue";
import AppProgramForm from "../components/molecules/AppProgramForm.vue";
import { useChangeAnnouncement } from "../composables/useChangeAnnouncement";
import { useCancellationDialogs } from "../composables/useCancellationDialogs";
import { useCurrentProgramMembershipRole } from "../composables/useCurrentProgramMembershipRole";
import { useProgramQuery } from "../composables/useProgram";
import { useProgramTimezone } from "../composables/useProgramTimezone";
import { useSentence } from "../composables/useSentence";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { announce, saveAndAnnounce } = useChangeAnnouncement();
const { confirmDeleteProgram } = useCancellationDialogs();
const powersync = getAppPowerSyncContext();
const programId = computed(() => String(route.params.programId ?? "").trim());

const { program: currentProgram, isReady: isProgramReady } = useProgramQuery(programId);
const programTimezone = useProgramTimezone(programId);
/** The rule of the server. */
const { isOwner: canDelete } = useCurrentProgramMembershipRole(programId);

const errorMessage = useSentence();

const isDeleting = ref(false);
/** Until the question opens: the data of a program that was just opened may still be on their way. */
const isCheckingDeletion = ref(false);

const hasBootstrapped = powersync.hasBootstrappedCollection;

const showNotFound = computed(() => {
    if (!hasBootstrapped.value) {
        return false;
    }
    const id = programId.value;
    if (id.length === 0) {
        return true;
    }
    return isProgramReady.value && currentProgram.value == null;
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
    changes,
    changedBookingQuestions,
}: ProgramFormSubmitPayload): Promise<string | null> {
    errorMessage.value = "";

    const id = programId.value;
    if (id.length === 0 || showNotFound.value) {
        errorMessage.value = () => t("programsEdit.notFound");
        return null;
    }

    try {
        const saved = await writeLocally("programs", (programs) =>
            programs.update(id, (draft) => {
                applyChanges(draft, changes as FormChanges<ProgramEditFormValues>, PROGRAM_COLUMNS);
                if (changedBookingQuestions !== undefined) {
                    // eslint-disable-next-line no-restricted-syntax -- The form gives them only when staff changed them.
                    draft.booking_questions = JSON.stringify(changedBookingQuestions);
                }
            }),
        );
        announce(saved, {
            kind: "saved",
            done: t("programsEdit.success"),
        });

        return id;
    } catch (error) {
        errorMessage.value = () => describeError(error, t("programsEdit.errorGeneric"));
        return null;
    }
}

async function confirmDelete(): Promise<void> {
    const program = currentProgram.value;
    if (program == null) {
        return;
    }

    isCheckingDeletion.value = true;
    await confirmDeleteProgram({
        program: { id: programId.value, name: String(program.name ?? "") },
        timezone: programTimezone.value,
        onOpenVoyages: (dateYmd) => {
            void router.push({
                name: "control.voyages.list",
                params: { programId: programId.value },
                query: withControlDayView({}, { dateYmd, showAllDates: dateYmd === null, showFinishedTrips: false }),
            });
        },
        onOpenTrips: (dateYmd) => {
            void router.push({
                name: "programs.control",
                params: { programId: programId.value },
                query: withControlDayView({}, { dateYmd, showAllDates: false, showFinishedTrips: false }),
            });
        },
        onOk: async () => {
            const id = programId.value;
            if (id.length === 0) {
                return;
            }

            isDeleting.value = true;
            await saveAndAnnounce(
                async () => {
                    const saved = await writeLocally("programs", (programs) => programs.delete(id));
                    await router.push({ name: "programs.list" });
                    return saved;
                },
                {
                    kind: "deleted",
                    done: t("programsEdit.deleted"),
                    errorGeneric: t("programsEdit.errorGeneric"),
                },
            );
            isDeleting.value = false;
        },
    });
    isCheckingDeletion.value = false;
}
</script>
