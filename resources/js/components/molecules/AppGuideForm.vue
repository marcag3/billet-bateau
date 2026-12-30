<template>
    <AppForm :has-changes="hasChanges" @submit="submit">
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
    </AppForm>
</template>

<script setup lang="ts">
import { useForm } from "vee-validate";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import {
    createEmptyGuideFormValues,
    createGuideFormSchema,
    type GuideFormValues,
} from "../../models/guides/guides.validation";
import { useSavedValues } from "../../composables/useSavedValues";
import type { FormChanges } from "../../utilities/form-changes";
import { createQuasarFieldBinder } from "../../validation/quasar-vee-fields";
import AppForm from "../ui/AppForm.vue";

const props = defineProps<{
    /**
     * When set, merges into form values (edit prefill).
     * When null, form resets to empty defaults.
     */
    seed: Partial<GuideFormValues> | null;
    disabled?: boolean;
    /** `changes` is for a saved row, which may have changed since. */
    submitFn: (values: GuideFormValues, changes: FormChanges<GuideFormValues>) => Promise<void>;
}>();

const { t } = useI18n();

const guideFormSchema = computed(() => createGuideFormSchema(t));
const form = useForm<GuideFormValues>({
    validationSchema: guideFormSchema,
    initialValues: createEmptyGuideFormValues(),
});
const { handleSubmit, defineField, isSubmitting } = form;

const quasarField = createQuasarFieldBinder(defineField);
const [name, nameProps] = quasarField("name");

const fieldsDisabled = computed(
    () => Boolean(props.disabled) || isSubmitting.value,
);

const { hasChanges, changesOf } = useSavedValues(form, () => ({ id: "", values: { ...createEmptyGuideFormValues(), ...props.seed } }));

const submit = handleSubmit((values) => props.submitFn(values, changesOf(values)));
</script>
