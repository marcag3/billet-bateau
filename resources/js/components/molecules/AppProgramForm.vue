<template>
    <AppForm :has-changes="hasChanges" @submit="submit" @refused="openAddressToCorrect">
        <div class="column gap-4">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                    <q-input v-model="name" v-bind="nameProps" outlined label-slot :disable="fieldsDisabled">
                        <template #label>
                            {{ t("programsCreate.name") }}
                            <span aria-hidden="true">*</span>
                        </template>
                    </q-input>
                </div>
                <div>
                    <q-input v-model="themeColor" v-bind="themeColorProps" outlined label-slot
                        :disable="fieldsDisabled">
                        <template #label>
                            {{ t("programsCreate.themeColor") }}
                            <span aria-hidden="true">*</span>
                        </template>
                        <template #append>
                            <q-icon name="colorize" class="cursor-pointer">
                                <q-popup-proxy cover transition-show="scale" transition-hide="scale">
                                    <q-color v-model="themeColor" format-model="hex" default-view="palette" />
                                </q-popup-proxy>
                            </q-icon>
                        </template>
                    </q-input>
                </div>
            </div>

            <q-input v-model="description" v-bind="descriptionProps" type="textarea" outlined autogrow
                :label="t('programsCreate.description')" :disable="fieldsDisabled" />

            <q-input v-if="isEditMode" v-model="slug" v-bind="slugProps" outlined :label="t('programsList.slug')"
                :hint="t('programsList.slugHint')" :disable="fieldsDisabled" />

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                    <q-input v-model="startDate" v-bind="startDateProps" type="date" outlined label-slot
                        :disable="fieldsDisabled">
                        <template #label>
                            {{ t("programsCreate.startDate") }}
                            <span aria-hidden="true">*</span>
                        </template>
                    </q-input>
                </div>
                <div>
                    <q-input v-model="endDate" v-bind="endDateProps" type="date" outlined label-slot
                        :disable="fieldsDisabled">
                        <template #label>
                            {{ t("programsCreate.endDate") }}
                            <span aria-hidden="true">*</span>
                        </template>
                    </q-input>
                </div>
            </div>

            <AppTimezoneSelect
                v-model="timezone"
                v-bind="timezoneProps"
                :label="t('programsCreate.timezone')"
                :hint="t('programsCreate.timezoneHint')"
                :disable="fieldsDisabled"
            />

            <AppTextRepeaterField v-model="bookingQuestionRows" :label="t('programsCreate.bookingQuestions')"
                :hint="t('programsCreate.bookingQuestionsHint', { count: MAX_BOOKING_QUESTIONS, length: MAX_BOOKING_QUESTION_LENGTH })"
                :item-label="(position) => t('programsCreate.bookingQuestionLabel', { index: position })"
                :max-items="MAX_BOOKING_QUESTIONS"
                :full-message="t('programsCreate.bookingQuestionsFull', { max: MAX_BOOKING_QUESTIONS })"
                :add-label="t('programsCreate.addBookingQuestion')"
                :remove-label="t('programsCreate.removeBookingQuestion')" :disabled="fieldsDisabled">
                <template #fields="{ index, value, setValue, label, disabled }">
                    <q-input :model-value="value" outlined :disable="disabled" :label="label"
                        :error="index in bookingQuestionIssues" :error-message="bookingQuestionError(index)"
                        @update:model-value="setValue" />
                </template>
            </AppTextRepeaterField>

            <q-input v-model="emailSignature" v-bind="emailSignatureProps" type="textarea" outlined autogrow
                :label="t('programsCreate.emailSignature')" :hint="t('programsCreate.emailSignatureHint')"
                :disable="fieldsDisabled" />

            <q-toggle v-model="isActive" v-bind="isActiveProps" :label="t('programsList.isActive')"
                :disable="fieldsDisabled" />

            <q-expansion-item v-model="isAddressOpen" :label="t('programsCreate.addressOptional')" icon="place"
                class="bg-grey-1 rounded-borders" dense-toggle>
                <div class="p-4 column gap-4">
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <q-input v-model="line1" v-bind="line1Props" outlined :label="t('programsCreate.line1')"
                                :disable="fieldsDisabled" />
                        </div>
                        <div>
                            <q-input v-model="line2" v-bind="line2Props" outlined :label="t('programsCreate.line2')"
                                :disable="fieldsDisabled" />
                        </div>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <q-input v-model="city" v-bind="cityProps" outlined :label="t('programsCreate.city')"
                                :disable="fieldsDisabled" />
                        </div>
                        <div>
                            <q-input v-model="postalCode" v-bind="postalCodeProps" outlined
                                :label="t('programsCreate.postalCode')" :disable="fieldsDisabled" />
                        </div>
                    </div>
                    <q-input v-model="country" v-bind="countryProps" outlined :label="t('programsCreate.country')"
                        :disable="fieldsDisabled" />
                </div>
            </q-expansion-item>

            <AppImageUploadField ref="imageUploadField" :label="t('programsCreate.image')" :disabled="fieldsDisabled"
                accept="image/jpeg,image/png,image/webp" :existing-image-url="existingBannerUrl"
                :presign-url="presignUpload.url()" />

            <slot name="actions" :meta="meta" :is-submitting="isSubmitting" :fields-disabled="fieldsDisabled" />
        </div>
    </AppForm>
</template>

<script setup lang="ts">
import { useForm } from "vee-validate";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { presignUpload } from "../../actions/App/Http/Controllers/Api/PresignUploadController";
import {
    createProgramCreateFormSchema,
    createProgramEditFormSchema,
    createEmptyProgramCreateFormValues,
    createEmptyProgramEditFormValues,
    type ProgramCreateFormValues,
    type ProgramEditFormValues,
    EMPTY_PROGRAM_ADDRESS,
} from "../../models/programs/programs.validation";
import type { ProgramFormSubmitPayload } from "../../models/programs/program-form";
import {
    findBookingQuestionIssues,
    MAX_BOOKING_QUESTION_LENGTH,
    MAX_BOOKING_QUESTIONS,
    parseBookingQuestionsInput,
} from "../../utilities/program-booking-questions";
import { createQuasarFieldBinder } from "../../validation/quasar-vee-fields";
import { writeLocally } from "../../powersync/local-writes";
import { useFollowedRow, useSavedValues } from "../../composables/useSavedValues";
import { useNotifyErrorFromCatch } from "../../composables/useNotifyErrorFromCatch";
import AppForm from "../ui/AppForm.vue";
import AppTextRepeaterField from "../ui/AppTextRepeaterField.vue";
import AppImageUploadField from "./AppImageUploadField.vue";
import AppTimezoneSelect from "./AppTimezoneSelect.vue";

const props = withDefaults(
    defineProps<{
        mode: "create" | "edit";
        programId?: string;
        seed?: ProgramEditFormValues | null;
        bookingQuestionSeed?: string[] | null;
        existingBannerUrl?: string;
        disabled?: boolean;
        /** Resolves to null when it refused, which it says. */
        submitFn: (payload: ProgramFormSubmitPayload) => Promise<string | null>;
    }>(),
    {
        programId: "",
        seed: null,
        bookingQuestionSeed: null,
        existingBannerUrl: "",
        disabled: false,
    },
);

const emit = defineEmits<{
    (e: "submitted", programId: string): void;
    (e: "banner-uploaded", publicUrl: string): void;
}>();

const { t } = useI18n();
const { notifyError } = useNotifyErrorFromCatch();

const imageUploadField = ref<InstanceType<typeof AppImageUploadField> | null>(null);
const isAddressOpen = ref(false);
const bookingQuestionRows = ref<string[]>([""]);
const bookingQuestionIssues = computed(() =>
    findBookingQuestionIssues(bookingQuestionRows.value, props.bookingQuestionSeed ?? []),
);

function bookingQuestionError(index: number): string {
    switch (bookingQuestionIssues.value[index]) {
        case "tooLong":
            return t("programsCreate.bookingQuestionTooLong", { max: MAX_BOOKING_QUESTION_LENGTH });
        case "tooMany":
            return t("programsCreate.bookingQuestionTooMany", { max: MAX_BOOKING_QUESTIONS });
        default:
            return "";
    }
}

const validationSchema = computed(() =>
    props.mode === "edit"
        ? createProgramEditFormSchema(t, () => props.seed)
        : createProgramCreateFormSchema(t),
);

const initialValues = computed(() =>
    props.mode === "edit"
        ? createEmptyProgramEditFormValues()
        : createEmptyProgramCreateFormValues(),
);

const isEditMode = props.mode === "edit";

const form = useForm<
    ProgramCreateFormValues | ProgramEditFormValues
>({
    validationSchema,
    initialValues: initialValues.value,
});
const { handleSubmit, defineField, errors, meta, isSubmitting } = form;

const quasarField = createQuasarFieldBinder(defineField);

const [name, nameProps] = quasarField("name");
const [description, descriptionProps] = quasarField("description");
const [themeColor, themeColorProps] = quasarField("themeColor");
const [startDate, startDateProps] = quasarField("startDate");
const [endDate, endDateProps] = quasarField("endDate");
const [timezone, timezoneProps] = quasarField("timezone");
const [emailSignature, emailSignatureProps] = quasarField("emailSignature");
const [isActive, isActiveProps] = quasarField("isActive");
const [line1, line1Props] = quasarField("line1");
const [line2, line2Props] = quasarField("line2");
const [city, cityProps] = quasarField("city");
const [postalCode, postalCodeProps] = quasarField("postalCode");
const [country, countryProps] = quasarField("country");

const slugBinding = isEditMode ? quasarField("slug") : null;
const slug = slugBinding?.[0];
const slugProps = slugBinding?.[1];

const fieldsDisabled = computed(
    () => Boolean(props.disabled) || isSubmitting.value,
);

/** A new program has its first values for a row. */
const { hasChanges: hasTypedChanges, changesOf } = useSavedValues<ProgramCreateFormValues | ProgramEditFormValues>(
    form,
    () => {
        const values = isEditMode ? props.seed : createEmptyProgramCreateFormValues();
        return values && { id: props.programId, values };
    },
    { onReset: () => imageUploadField.value?.clearSelection() },
);

const { hasChanges: hasChangedQuestions, changesOf: changedQuestionsOf } = useFollowedRow(
    () => (isEditMode && props.seed === null ? null : { id: props.programId, values: { questions: props.bookingQuestionSeed ?? [] } }),
    {
        read: () => bookingQuestionRows.value,
        write: ({ questions }, kept) => {
            const rows = kept.questions ?? questions;
            bookingQuestionRows.value = rows.length > 0 ? [...rows] : [""];
        },
        isSaving: isSubmitting,
    },
    { asSaved: { questions: parseBookingQuestionsInput } },
);

const hasChanges = computed(
    () => hasTypedChanges.value || hasChangedQuestions.value || (imageUploadField.value?.hasPendingSelection ?? false),
);

async function finalizeBannerAfterPersistence(programId: string): Promise<void> {
    const uploadResult = await imageUploadField.value?.uploadIfNeeded();
    if (uploadResult == null) {
        return;
    }

    await writeLocally("programs", (programs) =>
        programs.update(programId, (draft) => {
            draft.banner_object_key = uploadResult.objectKey;
            draft.banner_mime_type = uploadResult.mimeType;
            draft.banner_size_bytes = uploadResult.sizeBytes;
            draft.banner_etag = uploadResult.etag;
            draft.banner_uploaded_at = new Date().toISOString();
        }),
    );
    imageUploadField.value?.clearSelection();

    if (uploadResult.publicUrl.length > 0) {
        emit("banner-uploaded", uploadResult.publicUrl);
    }
}

const submit = handleSubmit(
    (values) => (Object.keys(bookingQuestionIssues.value).length > 0 ? undefined : save(values)),
    openAddressToCorrect,
);

/** A field of a closed panel cannot take the focus. */
function openAddressToCorrect(): void {
    if (Object.keys(EMPTY_PROGRAM_ADDRESS).some((field) => field in errors.value)) {
        isAddressOpen.value = true;
    }
}

async function save(values: ProgramCreateFormValues | ProgramEditFormValues): Promise<void> {
    const bookingQuestions = parseBookingQuestionsInput(bookingQuestionRows.value);
    const programId = await props.submitFn({
        values,
        bookingQuestions,
        changes: changesOf(values),
        changedBookingQuestions: changedQuestionsOf({ questions: bookingQuestions }).questions,
    });
    if (programId === null) {
        return;
    }
    try {
        await finalizeBannerAfterPersistence(programId);
    } catch (error) {
        notifyError(error, t("programsCreate.bannerUploadFailed"));
    }
    if (!isEditMode) {
        // The program exists: nothing is left to lose when its page changes.
        form.resetForm();
        bookingQuestionRows.value = [""];
        imageUploadField.value?.clearSelection();
    }
    emit("submitted", programId);
}
</script>
