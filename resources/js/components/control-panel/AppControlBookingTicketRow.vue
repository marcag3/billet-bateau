<template>
    <q-item class="px-0!">
        <q-item-section class="wrap-anywhere">
            <q-item-label>{{ line.name }}</q-item-label>
            <q-item-label caption class="text-grey-9">
                <template v-if="line.mark != null">
                    <q-icon :name="MANIFEST_MARKS[line.mark].icon" :color="MANIFEST_MARKS[line.mark].color" size="xs" />
                    {{ t(MANIFEST_MARKS[line.mark].labelKey) }} ·
                </template>
                {{ line.typeTitle }}
            </q-item-label>
            <q-item-label v-if="line.ticket.email" caption class="text-grey-9">{{ line.ticket.email }}</q-item-label>
        </q-item-section>
        <q-item-section side class="pl-2">
            <div class="row no-wrap">
                <q-btn
                    flat
                    no-caps
                    padding="xs"
                    color="primary"
                    class="min-h-11! min-w-11!"
                    :label="t('common.edit')"
                    :aria-label="t('programsControlAdmin.editTicketName', { name: line.name })"
                    :disable="!canEdit"
                    :aria-describedby="canEdit ? undefined : lockReasonId"
                    @click="emit('edit')"
                />
                <q-btn
                    flat
                    round
                    color="negative"
                    icon="delete"
                    class="min-h-11! min-w-11!"
                    :aria-label="t('programsControlAdmin.removeTicketName', { name: line.name })"
                    :disable="!canRemove"
                    :aria-describedby="canRemove ? undefined : lockReasonId"
                    @click="emit('remove')"
                />
            </div>
        </q-item-section>
    </q-item>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import type { BookingTicketLine } from '../../composables/useControlBookingEditForm';
import { MANIFEST_MARKS } from '../../utilities/control-panel-manifest';

defineProps<{
    line: BookingTicketLine;
    canEdit: boolean;
    canRemove: boolean;
    /** Id of the text that says why a button is disabled. */
    lockReasonId: string;
}>();

const emit = defineEmits<{
    edit: [];
    remove: [];
}>();

const { t } = useI18n();
</script>
