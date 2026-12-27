<template>
    <!-- Every way to close it goes through `onOpenUpdate`, which may keep it open. -->
    <q-dialog
        :model-value="open"
        no-route-dismiss
        :maximized="$q.screen.lt.sm"
        aria-labelledby="booking-edit-title"
        @update:model-value="onOpenUpdate"
    >
        <q-card class="column no-wrap full-width" :style="$q.screen.lt.sm ? undefined : { maxWidth: '640px' }">
            <q-card-section class="row items-center no-wrap py-1! pr-1!">
                <h2 id="booking-edit-title" class="text-subtitle1 m-0 col">
                    {{ t('programsControlAdmin.editBookingTitle') }}
                </h2>
                <q-btn
                    v-close-popup
                    flat
                    round
                    icon="close"
                    class="min-h-11! min-w-11!"
                    :aria-label="t('common.close')"
                />
            </q-card-section>
            <q-separator />

            <q-card-section class="col scroll">
                <AppControlBookingEditForm
                    v-if="normalizedBookingId.length > 0"
                    ref="formRef"
                    :booking-id="normalizedBookingId"
                    @deleted="emit('update:open', false)"
                />
            </q-card-section>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import AppControlBookingEditForm from './AppControlBookingEditForm.vue';

const props = defineProps<{
    open: boolean;
    bookingId: string;
}>();

const emit = defineEmits<{
    'update:open': [value: boolean];
}>();

const { t } = useI18n();

const formRef = useTemplateRef<InstanceType<typeof AppControlBookingEditForm>>('formRef');

const normalizedBookingId = computed(() => String(props.bookingId ?? '').trim());

async function onOpenUpdate(isOpen: boolean): Promise<void> {
    if (isOpen || (await (formRef.value?.confirmDiscard() ?? true))) {
        emit('update:open', isOpen);
    }
}
</script>
