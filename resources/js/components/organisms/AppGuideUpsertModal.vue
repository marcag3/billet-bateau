<template>
    <AppFormDialog
        v-model="dialogModel"
        aria-labelledby="guide-form-title"
        @hide="onDialogHide"
    >
        <q-card
            class="p-0"
            style="width: min(560px, 92vw); max-width: 100%"
        >
            <q-card-section class="row items-center pb-0!">
                <h2 id="guide-form-title" class="text-h6 m-0">
                    {{
                        modalMode === "edit"
                            ? t("guidesList.editPageTitle")
                            : t("guidesList.createPageTitle")
                    }}
                </h2>
                <q-space />
                <q-btn
                    v-close-popup
                    flat
                    round
                    dense
                    icon="close"
                    :aria-label="t('common.cancel')"
                />
            </q-card-section>

            <q-card-section>
                <AppGuideForm :key="editingId" :seed="formSeed" :submit-fn="onSubmitGuide">
                    <template #actions="{ isSubmitting: formSubmitting }">
                        <div class="row justify-end gap-2 mt-4">
                            <q-btn
                                v-close-popup
                                flat
                                :label="t('common.cancel')"
                                :disable="formSubmitting"
                            />
                            <AppSubmitButton
                                :label="
                                    modalMode === 'edit'
                                        ? t('guidesList.saveChanges')
                                        : t('guidesList.create')
                                "
                            />
                        </div>
                    </template>
                </AppGuideForm>
            </q-card-section>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { ulid } from "ulid";
import AppFormDialog from "../molecules/AppFormDialog.vue";
import AppGuideForm from "../molecules/AppGuideForm.vue";
import AppSubmitButton from "../ui/AppSubmitButton.vue";
import type { GuideFormValues } from "../../models/guides/guides.validation";
import type { GuideOutput } from "../../powersync/guides.collection";
import { getAppPowerSyncContext } from "../../powersync/app-powersync.runtime";
import { writeLocally } from "../../powersync/local-writes";
import { useChangeAnnouncement } from "../../composables/useChangeAnnouncement";
import { useEditedRow } from "../../composables/useEditedRow";
import { useProgramGuides } from "../../composables/useProgramGuides";
import { applyChanges, type FormChanges } from "../../utilities/form-changes";
import { UserFacingError } from "../../utilities/user-facing-error";

const { t } = useI18n();
const powersync = getAppPowerSyncContext();
const { saveAndAnnounce } = useChangeAnnouncement();

const dialogModel = ref(false);
const modalMode = ref<"create" | "edit">("create");
const { data: guides } = useProgramGuides(powersync.activeProgramIdRef);
const { openedRow, editedRow } = useEditedRow<GuideOutput>(() => guides.value);
const editingId = computed(() => String(editedRow.value?.id ?? ""));
const formSeed = computed(() => editedRow.value && rowToFormValues(editedRow.value));

function rowToFormValues(row: GuideOutput): GuideFormValues {
    return {
        name: String(row.name ?? ""),
    };
}

function closeModal(): void {
    dialogModel.value = false;
}

function resetModalState(): void {
    modalMode.value = "create";
    openedRow.value = null;
}

function onDialogHide(): void {
    resetModalState();
}

function openCreateModal(): void {
    modalMode.value = "create";
    openedRow.value = null;
    dialogModel.value = true;
}

function openEditModal(row: GuideOutput): void {
    modalMode.value = "edit";
    openedRow.value = row;
    dialogModel.value = true;
}

async function onSubmitGuide(values: GuideFormValues, changes: FormChanges<GuideFormValues>): Promise<void> {
    const idSnapshot = editingId.value;
    const wasEditing = idSnapshot.length > 0;

    await saveAndAnnounce(
        async () => {
            let saved;
            if (wasEditing) {
                saved = await writeLocally("guides", (guides) =>
                    guides.update(idSnapshot, (draft) => applyChanges(draft, changes, { name: (name) => ({ name }) })),
                );
            } else {
                const programId = powersync.activeProgramIdRef.value.trim();
                if (programId.length === 0) {
                    throw new UserFacingError(t("common.selectProgramFirst"));
                }
                saved = await writeLocally("guides", (guides) =>
                    guides.insert({
                        id: ulid(),
                        program_id: programId,
                        name: values.name,
                        staff_user_id: null,
                        retired_at: null,
                    }),
                );
            }
            closeModal();
            return saved;
        },
        {
            kind: "saved",
            done: wasEditing
                ? t("guidesList.changesSaved")
                : t("guidesList.created"),
            errorGeneric: t("guidesList.errorGeneric"),
        },
    );
}

defineExpose({
    openCreateModal,
    openEditModal,
});
</script>
