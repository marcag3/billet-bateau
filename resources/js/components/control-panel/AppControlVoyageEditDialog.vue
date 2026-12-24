<template>
    <AppFormDialog :model-value="open" aria-labelledby="voyage-edit-title" :has-changes="formRef?.hasChanges ?? false"
        :is-saving="formRef?.isSaving ?? false" @update:model-value="onDialogUpdate">
        <q-card style="min-width: 320px; max-width: 720px; width: 100%">
            <q-card-section class="row items-center q-pb-none">
                <h2 id="voyage-edit-title" class="text-h6 m-0 col">{{ t('programsControlAdmin.editVoyageTitle') }}</h2>
                <q-btn v-close-popup flat round dense icon="close" :aria-label="t('common.close')" />
            </q-card-section>

            <q-card-section class="scroll" style="max-height: 75vh">
                <AppControlVoyageEditForm
                    v-if="normalizedVoyageId.length > 0"
                    ref="formRef"
                    :voyage-id="normalizedVoyageId"
                    @deleted="onVoyageDeleted"
                    @open-booking="onOpenBooking"
                />
            </q-card-section>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import AppFormDialog from '../molecules/AppFormDialog.vue';
import AppControlVoyageEditForm from './AppControlVoyageEditForm.vue';

const props = defineProps<{
    open: boolean;
    voyageId: string;
}>();

const emit = defineEmits<{
    'update:open': [value: boolean];
    'open-booking': [bookingId: string];
}>();

const { t } = useI18n();

const formRef = useTemplateRef<InstanceType<typeof AppControlVoyageEditForm>>('formRef');

const normalizedVoyageId = computed(() => String(props.voyageId ?? '').trim());

function onDialogUpdate(value: boolean): void {
    emit('update:open', value);
}

function onVoyageDeleted(): void {
    emit('update:open', false);
}

function onOpenBooking(bookingId: string): void {
    emit('open-booking', bookingId);
}
</script>
