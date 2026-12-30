<template>
    <AppEntityCreatePageLayout :title="t('boatsList.createPageTitle')" :back-to="backTo"
        :back-label="t('boatsList.backToList')">
        <AppCardSection :label="t('boatsList.addNew')">
            <AppForm :has-changes="hasChanges" @submit="submit">
                <div class="column gap-4">
                    <q-input v-model="createName" v-bind="createNameProps" outlined :label="t('boatsList.name')"
                        :disable="isSubmitting" />
                    <AppWholeNumberField v-model="createCapacity" v-bind="createCapacityProps" outlined
                        :label="t('boatsList.capacity')" :hint="t('boatsList.capacityHint')" :disable="isSubmitting" />
                    <q-input v-model="createNotes" v-bind="createNotesProps" type="textarea" autogrow outlined
                        :label="t('boatsList.notes')" :disable="isSubmitting" />
                    <AppBoatTypeSelectField v-model="createBoatTypeId" v-bind="createBoatTypeIdProps"
                        :program-id="programId" :label="t('boatsList.boatType')" :disable="isSubmitting" />
                    <AppSubmitButton :label="t('boatsList.create')" class="self-start" />
                </div>
            </AppForm>
        </AppCardSection>
    </AppEntityCreatePageLayout>
</template>

<script setup lang="ts">
import { useForm } from "vee-validate";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import {
    createBoatCreateFormSchema,
    type BoatCreateFormValues,
} from "../models/boats/boats.validation";
import { createQuasarFieldBinder } from "../validation/quasar-vee-fields";
import { ulid } from "ulid";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { writeLocally } from "../powersync/local-writes";

const powersync = getAppPowerSyncContext();
import { useChangeAnnouncement } from "../composables/useChangeAnnouncement";
import { useFormBaseline } from "../composables/useFormBaseline";
import AppEntityCreatePageLayout from "../layouts/AppEntityCreatePageLayout.vue";
import AppCardSection from "../components/ui/AppCardSection.vue";
import AppBoatTypeSelectField from "../components/ui/AppBoatTypeSelectField.vue";
import AppForm from "../components/ui/AppForm.vue";
import AppSubmitButton from "../components/ui/AppSubmitButton.vue";
import AppWholeNumberField from "../components/ui/AppWholeNumberField.vue";
import { UserFacingError } from "../utilities/user-facing-error";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const activeProgramIdRef = powersync.activeProgramIdRef;
const { saveAndAnnounce } = useChangeAnnouncement();

const programId = computed(() => String(route.params.programId ?? "").trim());

const backTo = computed(() => ({
    name: "boats.list" as const,
    params: { programId: programId.value },
}));

const boatCreateSchema = computed(() => createBoatCreateFormSchema(t));
const { handleSubmit, defineField, isSubmitting, resetForm, values: typed } =
    useForm<BoatCreateFormValues>({
        validationSchema: boatCreateSchema,
        initialValues: {
            name: "",
            capacity: null,
            notes: "",
            boatTypeId: null,
        } as unknown as BoatCreateFormValues,
    });

const quasarField = createQuasarFieldBinder(defineField);

const [createName, createNameProps] = quasarField("name");
const [createCapacity, createCapacityProps] = quasarField("capacity");
const [createNotes, createNotesProps] = quasarField("notes");
const [createBoatTypeId, createBoatTypeIdProps] = quasarField("boatTypeId");

const { hasChanges } = useFormBaseline(() => typed);

const submit = handleSubmit(async (values: BoatCreateFormValues) => {
    await saveAndAnnounce(
        async () => {
            const pid = activeProgramIdRef.value.trim();
            if (pid.length === 0) {
                throw new UserFacingError(t("common.selectProgramFirst"));
            }
            const id = ulid();
            const notes = String(values.notes ?? "").trim();
            const boatTypeId =
                values.boatTypeId != null &&
                    String(values.boatTypeId).length > 0
                    ? String(values.boatTypeId)
                    : null;
            const saved = await writeLocally("boats", (boats) =>
                boats.insert({
                    id,
                    boat_type_id: boatTypeId,
                    program_id: pid,
                    name: values.name,
                    capacity: values.capacity,
                    notes: notes.length > 0 ? notes : null,
                    retired_at: null,
                }),
            );
            resetForm();
            await router.push({
                name: "boats.list",
                params: { programId: programId.value },
            });
            return saved;
        },
        {
            kind: "saved",
            done: t("boatsList.created"),
            errorGeneric: t("boatsList.errorGeneric"),
        },
    );
});
</script>
