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
                    @action="hasFailed = false"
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

            <q-card-section v-if="hasFailed" class="py-0">
                <AppAlertBanner variant="error" role="alert" class="mb-0!">{{ t('imageUploadField.cropFailed') }}</AppAlertBanner>
            </q-card-section>

            <q-card-actions ref="actionsRef" align="right">
                <q-btn v-close-popup flat no-caps :label="t('common.cancel')" />
                <q-btn
                    color="primary"
                    no-caps
                    :label="t('imageUploadField.cropApply')"
                    :loading="isApplying"
                    :disable="!isReady"
                    @click="onApply"
                />
            </q-card-actions>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import * as Sentry from '@sentry/vue';
import type { QCardActions } from 'quasar';
import { nextTick, onBeforeUnmount, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useImageCropper } from '../../composables/useImageCropper';
import AppAlertBanner from '../ui/AppAlertBanner.vue';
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
const actionsRef = useTemplateRef<QCardActions>('actionsRef');
const isApplying = ref(false);
const hasFailed = ref(false);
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
    hasFailed.value = false;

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
    hasFailed.value = false;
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
    hasFailed.value = false;

    try {
        const croppedFile = await exportCroppedFileFromSelection(selection, {
            fileName: props.fileName,
            mimeType: props.mimeType,
        });

        dialogOpen.value = false;
        emit('apply', croppedFile);
    } catch (error) {
        console.error('The cropped image could not be exported:', error);
        Sentry.captureException(error);
        hasFailed.value = true;
        await nextTick();
        // The sentence pushes the buttons out of the window.
        actionsRef.value?.$el.scrollIntoView?.({ block: 'nearest' });
    } finally {
        isApplying.value = false;
    }
}

onBeforeUnmount(() => {
    destroy();
    releaseLocalImageUrl();
});
</script>