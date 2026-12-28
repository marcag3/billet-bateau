<template>
    <q-page class="p-4">
        <AppPageHeader :title="t('programsCreate.title')" />

        <AppAlertBanner v-if="isServerOutOfReach" variant="info" role="status">
            {{ t("programsCreate.offlineHint") }}
        </AppAlertBanner>

        <AppCardSection :label="t('programsCreate.formSection')">
            <AppAlertBanner v-if="errorMessage.length > 0" variant="error">
                {{ errorMessage }}
            </AppAlertBanner>

            <AppProgramForm
                mode="create"
                :disabled="isBootstrapping"
                :submit-fn="onCreateProgram"
                @submitted="onProgramCreated"
            >
                <template #actions="{ isSubmitting: formSubmitting, fieldsDisabled }">
                    <div class="row gap-2">
                        <q-btn
                            color="primary"
                            type="submit"
                            :loading="formSubmitting"
                            :disable="fieldsDisabled"
                            :label="t('programsCreate.submit')"
                        />
                        <q-btn
                            flat
                            color="primary"
                            :disable="fieldsDisabled"
                            :label="t('common.programs')"
                            @click="goToProgramsList"
                        />
                    </div>
                </template>
            </AppProgramForm>
        </AppCardSection>
    </q-page>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { useQuasar } from "quasar";
import { ulid } from "ulid";
import { ref } from "vue";
import type { ProgramCreateFormValues } from "../models/programs/programs.validation";
import type { ProgramFormSubmitPayload } from "../models/programs/program-form";
import { useServerOutOfReach } from "../composables/useServerOutOfReach";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { writeLocally } from "../powersync/local-writes";
import { describeError } from "../utilities/describe-error";
import {
    normalizeThemeColor,
    buildInitialProgramSlug,
    isProgramArchivedByEndDateYmd,
    normalizeAddressRowFields,
} from "../utilities/program-helpers";
import AppPageHeader from "../components/ui/AppPageHeader.vue";
import AppAlertBanner from "../components/ui/AppAlertBanner.vue";
import AppCardSection from "../components/ui/AppCardSection.vue";
import AppProgramForm from "../components/molecules/AppProgramForm.vue";

const { t } = useI18n();
const router = useRouter();
const $q = useQuasar();
const powersync = getAppPowerSyncContext();

const isServerOutOfReach = useServerOutOfReach();
const errorMessage = ref("");
const isBootstrapping = ref(false);

async function ensureBootstrapped(): Promise<void> {
    if (!powersync.hasBootstrappedCollection.value) {
        isBootstrapping.value = true;
        try {
            await powersync.bootstrapAppPowerSync();
        } finally {
            isBootstrapping.value = false;
        }
    }
}

function goToProgramsList() {
    void router.push({ name: "programs.list" });
}

async function onCreateProgram({
    values,
    bookingQuestions,
}: ProgramFormSubmitPayload): Promise<string> {
    errorMessage.value = "";

    try {
        await ensureBootstrapped();

        const formValues = values as ProgramCreateFormValues;
        const id = ulid();
        const themeColor = normalizeThemeColor(formValues.themeColor);
        const addressFields = normalizeAddressRowFields({ ...formValues.address });

        await writeLocally("programs", (programs) =>
            programs.insert({
                id,
                name: formValues.name.trim(),
                description:
                    formValues.description.trim().length > 0
                        ? formValues.description.trim()
                        : null,
                theme_color: themeColor,
                is_active: formValues.isActive ? 1 : 0,
                slug: buildInitialProgramSlug(formValues.name, id),
                start_date: formValues.startDate,
                end_date: formValues.endDate,
                timezone: formValues.timezone,
                booking_questions: JSON.stringify(bookingQuestions),
                email_signature: formValues.emailSignature.trim().length > 0
                    ? formValues.emailSignature.trim()
                    : null,
                line_1: addressFields.line_1,
                line_2: addressFields.line_2,
                city: addressFields.city,
                postal_code: addressFields.postal_code,
                country: addressFields.country,
                banner_object_key: null,
                banner_mime_type: null,
                banner_size_bytes: null,
                banner_etag: null,
                banner_uploaded_at: null,
            }),
        );

        return id;
    } catch (error) {
        errorMessage.value = describeError(error, t("programsEdit.errorGeneric"));
        throw error;
    }
}

/** Goes to the tab of the list that shows the new program. */
function onProgramCreated(programId: string): void {
    const program = powersync.collections.programs.value?.get(programId);
    const isArchived = isProgramArchivedByEndDateYmd(program?.end_date, program?.timezone);

    $q.notify({ type: "positive", message: t("programsCreate.success") });
    void router.push({ name: "programs.list", query: isArchived ? { tab: "archived" } : {} });
}
</script>
