<template>
    <q-form ref="formRef" @submit="onSubmit">
        <div class="column gap-4">
            <q-input
                v-model="name"
                v-bind="nameProps"
                outlined
                :label="t('guidesList.name')"
                :disable="fieldsDisabled"
            />
            <slot
                name="actions"
                :is-submitting="isSubmitting"
                :fields-disabled="fieldsDisabled"
            />
        </div>
    </q-form>
</template>

<script setup lang="ts">
import { useForm } from "vee-validate";
import type { QForm } from "quasar";
import { computed, useTemplateRef } from "vue";
import { useI18n } from "vue-i18n";
import {
    createEmptyGuideFormValues,
    createGuideFormSchema,
    type GuideFormValues,
} from "../../models/guides/guides.validation";
import { useSavedValues } from "../../composables/useSavedValues";
import { focusFirstInvalidField } from "../../validation/focus-first-invalid-field";
import { createQuasarFieldBinder } from "../../validation/quasar-vee-fields";

const props = defineProps<{
    /**
     * When set, merges into form values (edit prefill).
     * When null, form resets to empty defaults.
     */
    seed: Partial<GuideFormValues> | null;
    disabled?: boolean;
    submitFn: (values: GuideFormValues) => Promise<void>;
}>();

const { t } = useI18n();

const formRef = useTemplateRef<QForm>("formRef");

const guideFormSchema = computed(() => createGuideFormSchema(t));
const form = useForm<GuideFormValues>({
    validationSchema: guideFormSchema,
    initialValues: createEmptyGuideFormValues(),
});
const { handleSubmit, defineField, meta, isSubmitting } = form;

const quasarField = createQuasarFieldBinder(defineField);
const [name, nameProps] = quasarField("name");

const fieldsDisabled = computed(
    () => Boolean(props.disabled) || isSubmitting.value,
);

useSavedValues(form, () => ({ id: "", values: { ...createEmptyGuideFormValues(), ...props.seed } }));

defineExpose({ hasChanges: computed(() => meta.value.dirty), isSaving: isSubmitting });

const submit = handleSubmit((values) => props.submitFn(values));

async function onSubmit(event?: Event): Promise<void> {
    await submit(event);
    await focusFirstInvalidField(formRef.value);
}
</script>
