<template>
    <q-form ref="formRef" @submit="onSubmit">
        <div class="column gap-4">
            <q-input v-model="name" v-bind="nameProps" outlined :label="t('productsList.name')"
                :disable="fieldsDisabled" />
            <q-input v-model="description" v-bind="descriptionProps" type="textarea" outlined autogrow
                :label="t('productsList.productDescription')" :hint="t('productsList.productDescriptionHint')"
                :disable="fieldsDisabled" />
            <AppWholeNumberField v-model="capacity" v-bind="capacityProps" outlined
                :label="t('productsList.capacity')" :hint="t('productsList.capacityHint')" :disable="fieldsDisabled" />
            <AppBoatTypeSelectField v-model="boatTypeId" v-bind="boatTypeIdProps" :program-id="programId"
                :label="t('productsList.boatType')" :disable="fieldsDisabled" />
            <AppWaterRouteSelectField v-model="waterRouteId" v-bind="waterRouteIdProps" :program-id="programId"
                :label="t('productsList.waterRoute')" :disable="fieldsDisabled" />

            <AppImageUploadField v-if="programId.trim().length > 0" ref="bannerUploadField"
                :label="t('productsList.image')" :hint="t('productsList.imageHint')" :disabled="fieldsDisabled"
                accept="image/jpeg,image/png,image/webp" :existing-image-url="existingBannerUrl" :preview-ratio="1"
                :presign-url="presignUpload.url()" :allow-clear-existing="persistedProductId.trim().length > 0 &&
                    existingBannerUrl.length > 0
                    " :clear-existing-loading="isClearingBanner" :clear-existing-aria-label="t('productsList.imageRemove')"
                @clear-existing="onRemovePersistedBanner" />

            <slot name="actions" :is-submitting="isSubmitting" :fields-disabled="fieldsDisabled" />
        </div>
    </q-form>
</template>

<script setup lang="ts">
import { useForm } from "vee-validate";
import type { QForm } from "quasar";
import { computed, ref, useTemplateRef } from "vue";
import { useI18n } from "vue-i18n";
import { presignUpload } from "../../actions/App/Http/Controllers/Api/PresignUploadController";
import {
    createEmptyProductUpsertFormValues,
    createProductUpsertFormSchema,
    type ProductUpsertFormSeed,
    type ProductUpsertFormValues,
} from "../../models/products/products.validation";
import { useSavedValues } from "../../composables/useSavedValues";
import { useNotifyErrorFromCatch } from "../../composables/useNotifyErrorFromCatch";
import { focusFirstInvalidField } from "../../validation/focus-first-invalid-field";
import { createQuasarFieldBinder } from "../../validation/quasar-vee-fields";
import { writeLocally } from "../../powersync/local-writes";
import { mediaObjectPublicUrl } from "../../utilities/media-url";
import AppBoatTypeSelectField from "../ui/AppBoatTypeSelectField.vue";
import AppWholeNumberField from "../ui/AppWholeNumberField.vue";
import AppWaterRouteSelectField from "../organisms/AppWaterRouteSelectField.vue";
import AppImageUploadField from "./AppImageUploadField.vue";

const props = defineProps<{
    programId: string;
    seed: Partial<ProductUpsertFormSeed> | null;
    persistedProductId?: string;
    existingBannerKey?: string | null;
    disabled?: boolean;
    /** Gives the id of the saved product, or null when it could not be saved. */
    submitFn: (values: ProductUpsertFormValues) => Promise<string | null>;
}>();

const emit = defineEmits<{
    (e: "submitted", productId: string): void;
}>();

const { t } = useI18n();
const { notifyError } = useNotifyErrorFromCatch();

const formRef = useTemplateRef<QForm>("formRef");
const bannerUploadField = ref<InstanceType<typeof AppImageUploadField> | null>(null);
const isClearingBanner = ref(false);

const persistedProductId = computed(() =>
    String(props.persistedProductId ?? "").trim(),
);

const existingBannerUrl = computed(() =>
    mediaObjectPublicUrl(props.existingBannerKey ?? null),
);

const productSchema = createProductUpsertFormSchema(t, () => props.seed);
const form = useForm<ProductUpsertFormSeed, ProductUpsertFormValues>({
    validationSchema: productSchema,
    initialValues: createEmptyProductUpsertFormValues(),
});
const { handleSubmit, defineField, meta, isSubmitting } = form;

const quasarField = createQuasarFieldBinder(defineField);
const [name, nameProps] = quasarField("name");
const [description, descriptionProps] = quasarField("description");
const [capacity, capacityProps] = quasarField("capacity");
const [boatTypeId, boatTypeIdProps] = quasarField("boatTypeId");
const [waterRouteId, waterRouteIdProps] = quasarField("waterRouteId");

const fieldsDisabled = computed(
    () => Boolean(props.disabled) || isSubmitting.value,
);

useSavedValues(
    form,
    () => ({
        id: persistedProductId.value,
        values: { ...createEmptyProductUpsertFormValues(), ...props.seed },
    }),
    { onReset: () => bannerUploadField.value?.clearSelection() },
);

async function finalizeBannerAfterPersistence(productId: string): Promise<void> {
    const result = await bannerUploadField.value?.uploadIfNeeded();
    if (result == null) {
        return;
    }
    await writeLocally("products", (products) =>
        products.update(productId, (draft) => {
            draft.banner_object_key = result.objectKey;
            draft.banner_mime_type = result.mimeType;
            draft.banner_size_bytes = result.sizeBytes;
            draft.banner_etag = result.etag;
            draft.banner_uploaded_at = new Date().toISOString();
        }),
    );
    bannerUploadField.value?.clearSelection();
}

async function onRemovePersistedBanner(): Promise<void> {
    const id = persistedProductId.value;
    if (id.length === 0 || fieldsDisabled.value) {
        return;
    }
    isClearingBanner.value = true;
    try {
        await writeLocally("products", (products) =>
            products.update(id, (draft) => {
                draft.banner_object_key = null;
                draft.banner_mime_type = null;
                draft.banner_size_bytes = null;
                draft.banner_etag = null;
                draft.banner_uploaded_at = null;
            }),
        );
    } catch (e) {
        notifyError(e, t("productsList.errorGeneric"));
    } finally {
        isClearingBanner.value = false;
    }
}

defineExpose({
    hasChanges: computed(() => meta.value.dirty || (bannerUploadField.value?.hasPendingSelection ?? false)),
    isSaving: isSubmitting,
});

const submit = handleSubmit(async (values) => {
    const productId = await props.submitFn(values);
    if (productId === null) {
        return;
    }
    try {
        await finalizeBannerAfterPersistence(productId);
    } catch (e) {
        notifyError(e, t("productsList.imageUploadFailed"));
    }
    emit("submitted", productId);
});

async function onSubmit(event?: Event): Promise<void> {
    await submit(event);
    await focusFirstInvalidField(formRef.value);
}
</script>
