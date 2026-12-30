<template>
    <AppEntityCreatePageLayout :title="t('templateDaysList.createPageTitle')" :back-to="backTo"
        :back-label="t('templateDaysList.backToList')">


        <AppCardSection :label="t('templateDaysList.addNew')">
            <AppForm :has-changes="hasChanges" @submit="submit">
                <div class="column gap-4">
                    <q-input v-model="name" v-bind="nameProps" outlined :label="t('templateDaysList.name')"
                        :disable="isSubmitting" />
                    <AppSubmitButton :label="t('templateDaysList.create')" class="self-start" />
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
import { createTemplateDayRow } from "../models/template-days/template-days.model";
import {
    createTemplateDayFormSchema,
    type TemplateDayFormValues,
} from "../models/template-days/template-days.validation";
import { createQuasarFieldBinder } from "../validation/quasar-vee-fields";
import { useChangeAnnouncement } from "../composables/useChangeAnnouncement";
import { useFormBaseline } from "../composables/useFormBaseline";
import AppEntityCreatePageLayout from "../layouts/AppEntityCreatePageLayout.vue";
import AppCardSection from "../components/ui/AppCardSection.vue";
import AppForm from "../components/ui/AppForm.vue";
import AppSubmitButton from "../components/ui/AppSubmitButton.vue";
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { saveAndAnnounce } = useChangeAnnouncement();

const programId = computed(() => String(route.params.programId ?? "").trim());

const backTo = computed(() => ({
    name: "template-days.list" as const,
    params: { programId: programId.value },
}));

const { handleSubmit, defineField, isSubmitting, resetForm, values: typed } = useForm<TemplateDayFormValues>({
    validationSchema: computed(() => createTemplateDayFormSchema(t)),
    initialValues: { name: "" },
});
const [name, nameProps] = createQuasarFieldBinder(defineField)("name");

const { hasChanges } = useFormBaseline(() => typed);

const submit = handleSubmit(async (values) => {
    await saveAndAnnounce(
        async () => {
            const saved = await createTemplateDayRow(values);
            resetForm();
            await router.push({
                name: "template-days.edit",
                params: { programId: programId.value, templateDayId: saved.value },
            });
            return saved;
        },
        {
            kind: "saved",
            done: t("templateDaysList.created"),
            errorGeneric: t("templateDaysList.errorGeneric"),
        },
    );
});
</script>
