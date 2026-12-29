<template>
    <section class="column gap-1">
        <div v-if="label.length > 0" class="text-caption text-grey-9" tabindex="-1" data-focus-anchor>
            {{ label }}
        </div>

        <q-card
            flat
            bordered
            class="relative"
            :class="[
                compactPreview ? 'self-start' : 'w-full',
                !hasPreview && 'border-dashed',
                isDragOver && 'bg-blue-1',
                (disabled || isUploading) && 'opacity-70',
            ]"
            :style="cardStyle"
            @dragover.prevent="onDragOver"
            @dragleave.prevent="isDragOver = false"
            @drop.prevent="onDrop"
        >
            <q-card-section
                class="p-0! cursor-pointer"
                :class="(disabled || isUploading) && 'cursor-not-allowed'"
                role="button"
                tabindex="0"
                :aria-label="dropzoneAriaLabel"
                :aria-invalid="fieldError.length > 0 || undefined"
                :aria-describedby="fieldError.length > 0 ? errorId : undefined"
                @click="onDropzoneClick"
                @keydown.enter.prevent="onDropzoneKeydown"
                @keydown.space.prevent="onDropzoneKeydown"
            >
                <q-img
                    v-if="hasPreview"
                    :src="displayPreviewUrl"
                    :ratio="previewRatio"
                    :fit="compactPreview ? 'cover' : 'contain'"
                    :class="!compactPreview && 'w-full'"
                    :style="compactPreview ? undefined : previewStyle"
                />

                <div
                    v-else
                    class="column items-center justify-center p-4 text-center"
                    :class="!compactPreview && 'w-full'"
                    :style="emptyStateStyle"
                >
                    <q-icon name="image" size="md" color="grey-7" />
                    <div class="text-body2 mt-2">{{ t('imageUploadField.emptyHint') }}</div>
                    <div v-if="hint.length > 0" class="text-caption text-grey-9 mt-1">
                        {{ hint }}
                    </div>
                </div>
            </q-card-section>

            <q-card-section v-if="showActions" class="pt-2! pb-2!" @click.stop>
                <div class="row gap-2">
                    <q-btn
                        flat
                        dense
                        no-caps
                        color="primary"
                        :label="t('imageUploadField.replace')"
                        :disable="disabled || isUploading"
                        @click="openFilePicker"
                    />
                    <q-btn
                        v-if="showRemoveAction"
                        flat
                        dense
                        no-caps
                        color="negative"
                        :label="removeActionLabel"
                        :loading="clearExistingLoading"
                        :disable="disabled || isUploading"
                        @click="onRemove"
                    />
                </div>
            </q-card-section>
        </q-card>

        <div v-if="fieldError.length > 0" :id="errorId" class="text-negative text-caption" role="alert">
            {{ fieldError }}
        </div>
        <div v-else-if="isServerOutOfReach" class="text-caption text-grey-9" role="status">
            {{ t('imageUploadField.needsConnection') }}
        </div>
        <q-btn
            v-if="refusal.length > 0"
            flat
            dense
            no-caps
            class="self-start"
            color="negative"
            :label="t('imageUploadField.removeRefused')"
            :disable="disabled || isUploading"
            @click="refusal = ''"
        />

        <q-file
            ref="fileInputRef"
            v-model="fileModel"
            class="hidden"
            :accept="accept"
            :max-files="1"
            :disable="disabled || isUploading"
            @update:model-value="onFileModelUpdated"
            @rejected="refusal = () => t('imageUploadField.invalidType')"
        />

        <AppImageCropDialog
            v-if="croppable"
            v-model="cropDialogOpen"
            :image-file="cropSourceFile"
            :aspect-ratio="previewRatio"
            :file-name="cropSourceFileName"
            :mime-type="cropSourceMimeType"
            @apply="onCropApplied"
            @cancel="onCropCancelled"
            @unreadable="refusal = () => t('imageUploadField.unreadable')"
            @hidden="onCropDialogHidden"
        />
    </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useFormChild, type QFile } from 'quasar';
import { useSentence } from '../../composables/useSentence';
import { useServerOutOfReach } from '../../composables/useServerOutOfReach';
import { isServerUnreachable } from '../../services/http.client';
import { describeError } from '../../utilities/describe-error';
import { fileMatchesAccept } from '../../utilities/image-accept';
import { IMAGE_MAX_SIZE_BYTES, normalizeImageFiles } from '../../utilities/image-files';
import type { ImageDirectUploadResult } from '../../utilities/image-uploader';
import { uploadImageViaPresignedPut } from '../../utilities/image-uploader';
import { UserFacingError } from '../../utilities/user-facing-error';
import AppImageCropDialog from './AppImageCropDialog.vue';

const props = withDefaults(
    defineProps<{
        label: string;
        hint?: string;
        accept?: string;
        disabled?: boolean;
        existingImageUrl?: string;
        presignUrl?: string;
        clearable?: boolean;
        previewMaxWidthPx?: number;
        previewMaxHeightPx?: number;
        previewRatio?: number;
        allowClearExisting?: boolean;
        clearExistingLoading?: boolean;
        clearExistingAriaLabel?: string;
        croppable?: boolean;
    }>(),
    {
        hint: '',
        accept: 'image/jpeg,image/png,image/webp',
        disabled: false,
        existingImageUrl: '',
        presignUrl: '',
        clearable: true,
        previewMaxWidthPx: 0,
        previewMaxHeightPx: 240,
        previewRatio: 16 / 9,
        allowClearExisting: false,
        clearExistingLoading: false,
        clearExistingAriaLabel: '',
        croppable: true,
    },
);

const emit = defineEmits<{
    uploaded: [payload: ImageDirectUploadResult];
    cleared: [];
    'clear-existing': [];
}>();

const { t } = useI18n();
const isServerOutOfReach = useServerOutOfReach();

const fileInputRef = useTemplateRef<InstanceType<typeof QFile>>('fileInputRef');
const fileModel = ref<File | File[] | null>(null);
const pendingUploadFile = ref<File | null>(null);
const pendingPreviewUrl = ref<string | null>(null);
const isUploading = ref(false);
const isDragOver = ref(false);
const errorId = useId();
/** Why the last file chosen is not in the field. The one chosen before it, if any, still is. */
const refusal = useSentence();
/** Why the image of the field is not on the server. The next save of the form tries again. */
const sendingFailure = useSentence();
const fieldError = computed(() => refusal.value || sendingFailure.value);
// The form stops on a refused file, as on the `rules` of another field: saved without it, the person would think that
// the image is there.
useFormChild({ validate: () => refusal.value.length === 0, requiresQForm: true });
const cropDialogOpen = ref(false);
const cropSourceFile = ref<File | null>(null);
const cropSourceFileName = ref('image.jpg');
const cropSourceMimeType = ref('image/jpeg');

const compactPreview = computed(
    () => typeof props.previewMaxWidthPx === 'number' && props.previewMaxWidthPx > 0,
);

const cardStyle = computed(() => {
    const width = props.previewMaxWidthPx;
    if (typeof width !== 'number' || width <= 0) {
        return undefined;
    }

    const widthPx = `${String(width)}px`;
    return {
        maxWidth: widthPx,
        width: widthPx,
    };
});

const previewStyle = computed(() => ({
    height: `${String(props.previewMaxHeightPx)}px`,
    // Quasar's ratio times this height would make a width that widens the page on a phone.
    aspectRatio: 'auto',
}));

const emptyStateStyle = computed(() => {
    if (compactPreview.value) {
        const size = `${String(props.previewMaxWidthPx)}px`;
        return { width: size, minHeight: size };
    }

    return {
        height: `${String(props.previewMaxHeightPx)}px`,
    };
});

const hasPendingSelection = computed(() => pendingUploadFile.value != null);

const displayPreviewUrl = computed(() => {
    if (pendingPreviewUrl.value != null && pendingPreviewUrl.value.length > 0) {
        return pendingPreviewUrl.value;
    }

    return props.existingImageUrl;
});

const hasPreview = computed(() => displayPreviewUrl.value.length > 0);

const dropzoneAriaLabel = computed(() => {
    if (props.label.length > 0) {
        return props.label;
    }

    return t('imageUploadField.emptyHint');
});

const showActions = computed(
    () => hasPreview.value || hasPendingSelection.value || props.existingImageUrl.length > 0,
);

const showRemoveAction = computed(() => {
    if (hasPendingSelection.value) {
        return props.clearable;
    }

    return props.allowClearExisting && props.existingImageUrl.length > 0;
});

const removeActionLabel = computed(() => {
    if (hasPendingSelection.value) {
        return t('imageUploadField.clear');
    }

    if (props.clearExistingAriaLabel.length > 0) {
        return props.clearExistingAriaLabel;
    }

    return t('imageUploadField.remove');
});

function revokePendingPreview(): void {
    if (pendingPreviewUrl.value != null) {
        URL.revokeObjectURL(pendingPreviewUrl.value);
        pendingPreviewUrl.value = null;
    }
}

function closeCropDialog(): void {
    cropDialogOpen.value = false;
}

function onCropDialogHidden(): void {
    cropSourceFile.value = null;
}

function clearPendingSelection(): void {
    pendingUploadFile.value = null;
    revokePendingPreview();
}

function setPendingFile(file: File): void {
    if (file.size > IMAGE_MAX_SIZE_BYTES) {
        refusal.value = () => t('imageUploadField.tooLarge');
        return;
    }

    clearSelection();
    pendingUploadFile.value = file;
    pendingPreviewUrl.value = URL.createObjectURL(file);
}

function openFilePicker(): void {
    if (props.disabled || isUploading.value) {
        return;
    }

    fileInputRef.value?.pickFiles();
}

function onDropzoneClick(): void {
    if (props.disabled || isUploading.value) {
        return;
    }

    openFilePicker();
}

function onDropzoneKeydown(): void {
    onDropzoneClick();
}

function onDragOver(): void {
    if (props.disabled || isUploading.value) {
        return;
    }

    isDragOver.value = true;
}

function ingestFile(file: File): void {
    if (!fileMatchesAccept(file, props.accept)) {
        refusal.value = () => t('imageUploadField.invalidType');
        return;
    }

    if (file.size === 0) {
        refusal.value = () => t('imageUploadField.unreadable');
        return;
    }

    fileModel.value = null;

    if (!props.croppable) {
        setPendingFile(file);
        return;
    }

    cropSourceFileName.value = file.name;
    cropSourceMimeType.value = file.type.length > 0 ? file.type : 'image/jpeg';
    cropSourceFile.value = file;
    cropDialogOpen.value = true;
}

function onCropApplied(file: File): void {
    setPendingFile(file);
}

function onCropCancelled(): void {
    fileModel.value = null;
}

function onFileModelUpdated(value: File | File[] | null): void {
    const files = normalizeImageFiles(value);
    const file = files[0];
    if (!(file instanceof File)) {
        return;
    }

    ingestFile(file);
}

function onDrop(event: DragEvent): void {
    isDragOver.value = false;

    if (props.disabled || isUploading.value) {
        return;
    }

    const file = event.dataTransfer?.files.item(0);
    if (!(file instanceof File)) {
        return;
    }

    ingestFile(file);
}

function onRemove(): void {
    if (hasPendingSelection.value) {
        clearSelection();
        emit('cleared');
        return;
    }

    emit('clear-existing');
}

async function runUpload(presignUrl: string): Promise<ImageDirectUploadResult | null> {
    if (presignUrl.length === 0) {
        return null;
    }

    const file = pendingUploadFile.value;
    if (!(file instanceof File)) {
        return null;
    }

    if (isUploading.value) {
        return null;
    }

    isUploading.value = true;
    try {
        const result = await uploadImageViaPresignedPut(file, presignUrl);
        emit('uploaded', result);
        clearSelection();
        return result;
    } catch (error: unknown) {
        if (isServerUnreachable(error)) {
            // The form around this field is saved: its own message must say what is left to do.
            const sentence = () => t('imageUploadField.notSent');
            sendingFailure.value = sentence;
            throw new UserFacingError(sentence(), { cause: error });
        }
        sendingFailure.value = () => describeError(error, t('imageUploadField.uploadFailed'));
        throw error;
    } finally {
        isUploading.value = false;
    }
}

async function uploadIfNeeded(override?: {
    presignUrl: string;
}): Promise<ImageDirectUploadResult | null> {
    const presign = override?.presignUrl ?? props.presignUrl;
    return runUpload(presign);
}

function clearSelection(): void {
    clearPendingSelection();
    fileModel.value = null;
    refusal.value = '';
    sendingFailure.value = '';
}

onBeforeUnmount(() => {
    closeCropDialog();
    cropSourceFile.value = null;
    clearPendingSelection();
});

defineExpose({
    uploadIfNeeded,
    clearSelection,
    /** An image is chosen, and not uploaded yet. */
    hasPendingSelection,
});
</script>
