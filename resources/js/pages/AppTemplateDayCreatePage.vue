<template>
    <AppEntityCreatePageLayout :title="t('templateDaysList.createPageTitle')" :back-to="backTo"
        :back-label="t('templateDaysList.backToList')">


        <AppCardSection :label="t('templateDaysList.addNew')">
            <q-form ref="formRef" @submit.prevent="onSubmit">
                <div class="column gap-4">
                    <q-input v-model="name" v-bind="nameProps" outlined :label="t('templateDaysList.name')"
                        :disable="isSubmitting" />
                    <q-btn color="primary" type="submit" :label="t('templateDaysList.create')" :loading="isSubmitting"
                        :disable="isSubmitting || programId.length === 0" class="self-start" />
                </div>
            </q-form>
        </AppCardSection>
    </AppEntityCreatePageLayout>
</template>

<script setup lang="ts">
import { useForm } from "vee-validate";
import type { QForm } from "quasar";
import { computed, useTemplateRef } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { createTemplateDayRow } from "../models/template-days/template-days.model";
import {
    createTemplateDayFormSchema,
    type TemplateDayFormValues,
} from "../models/template-days/template-days.validation";
import { focusFirstInvalidField } from "../validation/focus-first-invalid-field";
import { createQuasarFieldBinder } from "../validation/quasar-vee-fields";
import { useNotifyAsyncAction } from "../composables/useNotifyAsyncAction";
import AppEntityCreatePageLayout from "../layouts/AppEntityCreatePageLayout.vue";
import AppCardSection from "../components/ui/AppCardSection.vue";
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { runWithNotify } = useNotifyAsyncAction();

const programId = computed(() => String(route.params.programId ?? "").trim());

const backTo = computed(() => ({
    name: "template-days.list" as const,
    params: { programId: programId.value },
}));

const formRef = useTemplateRef<QForm>("formRef");
const { handleSubmit, defineField, isSubmitting } = useForm<TemplateDayFormValues>({
    validationSchema: createTemplateDayFormSchema(t),
    initialValues: { name: "" },
});
const [name, nameProps] = createQuasarFieldBinder(defineField)("name");

const submit = handleSubmit(async (values) => {
    await runWithNotify(
        async () => {
            const id = await createTemplateDayRow(values);
            await router.push({
                name: "template-days.edit",
                params: { programId: programId.value, templateDayId: id },
            });
        },
        {
            successMessage: t("templateDaysList.created"),
            errorGeneric: t("templateDaysList.errorGeneric"),
        },
    );
});

async function onSubmit(event?: Event): Promise<void> {
    await submit(event);
    await focusFirstInvalidField(formRef.value);
}
</script>
