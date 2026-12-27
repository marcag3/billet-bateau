<template>
    <AppFormDialog :model-value="dialogOpen" aria-labelledby="image-crop-title" :has-changes="isAdjusted"
        :is-saving="isApplying" @update:model-value="close" @show="onDialogShow" @hide="onDialogHide">
        <q-card class="w-[min(920px,96vw)] max-w-full">
            <q-card-section class="row items-center pb-0">
                <h2 id="image-crop-title" class="text-h6 m-0">{{ t('imageUploadField.cropTitle') }}</h2>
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
                <div
                    ref="cropContainerRef"
                    class="w-full h-[min(70vh,720px)] min-h-[400px] overflow-hidden [&_cropper-canvas]:h-full rounded-borders bg-grey-9"
                />

                <div class="mt-4">
                    <div class="text-caption text-grey-9 mb-1">
                        {{ t('imageUploadField.cropZoom') }}
                    </div>
                    <q-slider
                        v-model="zoom"
                        :min="minZoomMultiplier"
                        :max="maxZoomMultiplier"
                        :step="0.01"
                        color="primary"
                        label
                        :disable="!isReady"
                        @update:model-value="onZoomUpdated"
                    />
                </div>
            </q-card-section>

            <q-card-actions align="right">
                <q-btn v-close-popup flat no-caps :label="t('common.cancel')" />
                <q-btn
                    color="primary"
                    no-caps
                    :label="t('imageUploadField.cropApply')"
                    :loading="isApplying"
                    :disable="!isReady || isApplying"
                    @click="onApply"
                />
            </q-card-actions>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useImageCropper } from '../../composables/useImageCropper';
import AppFormDialog from './AppFormDialog.vue';
import { TechnicalError } from '../../utilities/technical-error';
import { exportCroppedFileFromSelection } from '../../utilities/image-crop';

const props = defineProps<{
    imageFile: File | null;
    aspectRatio: number;
    fileName: string;
    mimeType: string;
}>();

const dialogOpen = defineModel<boolean>({ required: true });

const emit = defineEmits<{
    apply: [file: File];
    cancel: [];
    hidden: [];
    unreadable: [];
}>();

const { t } = useI18n();

const cropContainerRef = useTemplateRef<HTMLElement>('cropContainerRef');
const isApplying = ref(false);
const localImageUrl = ref('');

const {
    isReady,
    isAdjusted,
    zoom,
    minZoomMultiplier,
    maxZoomMultiplier,
    mount,
    destroy,
    setZoomMultiplier,
    getSelection,
} = useImageCropper();

function releaseLocalImageUrl(): void {
    if (localImageUrl.value.length === 0) {
        return;
    }

    URL.revokeObjectURL(localImageUrl.value);
    localImageUrl.value = '';
}

async function mountCropper(file: File): Promise<void> {
    releaseLocalImageUrl();
    localImageUrl.value = URL.createObjectURL(file);
    await nextTick();

    const container = cropContainerRef.value;

    if (container == null) {
        throw new TechnicalError('Unable to initialize crop surface.');
    }

    const image = new Image();
    image.src = localImageUrl.value;

    await mount(container, image, props.aspectRatio);
}

function onZoomUpdated(value: number | null): void {
    if (value != null) {
        setZoomMultiplier(value);
    }
}

function close(): void {
    dialogOpen.value = false;
    emit('cancel');
}

function onDialogHide(): void {
    destroy();
    releaseLocalImageUrl();
    emit('hidden');
}

async function onDialogShow(): Promise<void> {
    const file = props.imageFile;
    if (!(file instanceof File)) {
        close();
        return;
    }

    try {
        await mountCropper(file);
    } catch {
        // Closing the dialog while the image loads also ends up here.
        if (dialogOpen.value) {
            close();
            emit('unreadable');
        }
    }
}

async function onApply(): Promise<void> {
    const selection = getSelection();
    if (!isReady.value || isApplying.value || selection == null) {
        return;
    }

    isApplying.value = true;

    try {
        const croppedFile = await exportCroppedFileFromSelection(selection, {
            fileName: props.fileName,
            mimeType: props.mimeType,
        });

        dialogOpen.value = false;
        emit('apply', croppedFile);
    } finally {
        isApplying.value = false;
    }
}

onBeforeUnmount(() => {
    destroy();
    releaseLocalImageUrl();
});
</script>