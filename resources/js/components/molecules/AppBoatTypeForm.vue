<template>
    <AppForm :has-changes="hasTypedChanges || (bannerUploadField?.hasPendingSelection ?? false)" class="column gap-4" @submit="submit">
        <q-input
            v-model="name"
            outlined
            dense
            autofocus
            :label="t('boatTypesList.name')"
            v-bind="nameProps"
            :disable="isSubmitting"
        />

        <AppImageUploadField
            ref="bannerUploadField"
            :label="t('boatTypesList.image')"
            :hint="t('boatTypesList.imageHint')"
            :disabled="isSubmitting"
            accept="image/jpeg,image/png,image/webp"
            :existing-image-url="bannerPreviewUrl"
            :presign-url="presignUpload.url()"
            :allow-clear-existing="isEditMode && bannerPreviewUrl.length > 0"
            :clear-existing-loading="isClearingBanner"
            :clear-existing-aria-label="t('boatTypesList.removeImage')"
            @clear-existing="onRemoveBanner"
        />

        <div class="row justify-end gap-2">
            <q-btn
                v-close-popup
                flat
                :label="t('common.dismiss')"
                :disable="isSubmitting"
                type="button"
            />
            <AppSubmitButton
                :label="isEditMode ? t('boatTypesList.save') : t('boatTypesList.create')"
            />
        </div>
    </AppForm>
</template>

<script setup lang="ts">
import { useForm } from 'vee-validate';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ulid } from 'ulid';
import { useLiveQuery } from '../../composables/useLiveQuery';
import { eq } from '@tanstack/db';
import { getAppPowerSyncContext } from "../../powersync/app-powersync.runtime";
import { liveQueryRow } from '../../powersync/live-query-casts';
import { writeLocally } from '../../powersync/local-writes';

const powersync = getAppPowerSyncContext();
import {
    createBoatTypeFormSchema,
    createEmptyBoatTypeFormValues,
    type BoatTypeFormValues,
} from '../../models/boat-types/boat-types.validation';
import { useSavedValues } from '../../composables/useSavedValues';
import { useChangeAnnouncement } from '../../composables/useChangeAnnouncement';
import { useNotifyErrorFromCatch } from '../../composables/useNotifyErrorFromCatch';
import { createQuasarFieldBinder } from '../../validation/quasar-vee-fields';
import { presignUpload } from '../../actions/App/Http/Controllers/Api/PresignUploadController';
import type { BoatTypeOutput } from '../../powersync/boat-types.collection';
import AppImageUploadField from './AppImageUploadField.vue';
import AppForm from '../ui/AppForm.vue';
import AppSubmitButton from '../ui/AppSubmitButton.vue';
import { applyChanges } from '../../utilities/form-changes';
import { mediaObjectPublicUrl } from '../../utilities/media-url';

const props = defineProps<{
    programId: string;
    boatTypeId: string | null;
}>();

const emit = defineEmits<{
    (e: 'success', payload: { id: string; mode: 'create' | 'edit' }): void;
}>();

const { t } = useI18n();
const { announce } = useChangeAnnouncement();
const { notifyError } = useNotifyErrorFromCatch();

const boatTypesCollection = powersync.collections.boat_types;

const boatTypeFormSchema = computed(() => createBoatTypeFormSchema(t));
const form = useForm<BoatTypeFormValues>({
    validationSchema: boatTypeFormSchema,
    initialValues: createEmptyBoatTypeFormValues(),
    validateOnMount: true,
});
const { handleSubmit, defineField, isSubmitting } = form;

const quasarField = createQuasarFieldBinder(defineField);
const [name, nameProps] = quasarField('name');

const bannerUploadField = ref<InstanceType<typeof AppImageUploadField> | null>(null);
const isClearingBanner = ref(false);

const boatTypeIdRef = computed(() =>
    props.boatTypeId != null && String(props.boatTypeId).length > 0
        ? String(props.boatTypeId)
        : '',
);

const { data: boatTypeRows } = useLiveQuery(
    (queryBuilder) => {
        const col = boatTypesCollection.value;
        const id = boatTypeIdRef.value;
        if (!col || id.length === 0) {
            return undefined;
        }
        return queryBuilder.from({ bt: col }).where(({ bt }) => eq(bt.id, id));
    },
    [boatTypesCollection, boatTypeIdRef],
);

const editedBoatType = computed(() => liveQueryRow<BoatTypeOutput>(boatTypeRows.value?.[0]));

const bannerPreviewUrl = computed(() => mediaObjectPublicUrl(editedBoatType.value?.banner_object_key));

const isEditMode = computed(
    () => props.boatTypeId != null && String(props.boatTypeId).length > 0,
);

const { hasChanges: hasTypedChanges, changesOf } = useSavedValues(
    form,
    () => {
        const id = boatTypeIdRef.value;
        const row = editedBoatType.value;
        if (id === '') {
            return { id, values: createEmptyBoatTypeFormValues() };
        }

        return row ? { id, values: { name: String(row.name ?? '') } } : null;
    },
    { onReset: () => bannerUploadField.value?.clearSelection() },
);

async function uploadBannerIfNeeded(boatTypeUlid: string): Promise<void> {
    const result = await bannerUploadField.value?.uploadIfNeeded();
    if (result == null) {
        return;
    }
    await writeLocally('boat_types', (boatTypes) =>
        boatTypes.update(boatTypeUlid, (draft) => {
            draft.banner_object_key = result.objectKey;
            draft.banner_mime_type = result.mimeType;
            draft.banner_size_bytes = result.sizeBytes;
            draft.banner_etag = result.etag;
            draft.banner_uploaded_at = new Date().toISOString();
        }),
    );
}

async function onRemoveBanner(): Promise<void> {
    if (isSubmitting.value) {
        return;
    }
    const id = props.boatTypeId;
    if (id == null || id.length === 0) {
        return;
    }
    isClearingBanner.value = true;
    try {
        await writeLocally('boat_types', (boatTypes) =>
            boatTypes.update(id, (draft) => {
                draft.banner_object_key = null;
                draft.banner_mime_type = null;
                draft.banner_size_bytes = null;
                draft.banner_etag = null;
                draft.banner_uploaded_at = null;
            }),
        );
    } catch (e) {
        notifyError(e, t('boatTypesList.errorGeneric'));
    } finally {
        isClearingBanner.value = false;
    }
}

const submit = handleSubmit(async (values: BoatTypeFormValues) => {
    try {
        if (isEditMode.value) {
            const id = String(props.boatTypeId);
            const changes = changesOf(values);
            const saved = await writeLocally('boat_types', (boatTypes) =>
                boatTypes.update(id, (draft) => applyChanges(draft, changes, { name: (name) => ({ name }) })),
            );
            announce(saved, { kind: 'saved', done: t('boatTypesList.updated') });
            emit('success', { id, mode: 'edit' });
            try {
                await uploadBannerIfNeeded(id);
            } catch (e) {
                notifyError(e, t('boatTypesList.imageUploadFailed'));
            }
            return;
        }

        const id = ulid();
        const saved = await writeLocally('boat_types', (boatTypes) =>
            boatTypes.insert({
                id,
                program_id: props.programId,
                name: values.name,
                banner_object_key: null,
                banner_mime_type: null,
                banner_size_bytes: null,
                banner_etag: null,
                banner_uploaded_at: null,
            }),
        );
        announce(saved, { kind: 'saved', done: t('boatTypesList.created') });
        emit('success', { id, mode: 'create' });
        try {
            await uploadBannerIfNeeded(id);
        } catch (e) {
            notifyError(e, t('boatTypesList.imageUploadFailed'));
        }
    } catch (e) {
        notifyError(e, t('boatTypesList.errorGeneric'));
    }
});
</script>
