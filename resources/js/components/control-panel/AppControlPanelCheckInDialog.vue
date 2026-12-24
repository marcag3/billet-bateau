<template>
    <q-dialog v-model="open">
        <q-card style="min-width: 320px; max-width: 480px">
            <q-card-section class="text-h6">
                {{ t('programsControl.checkInWhoIsHere') }}
            </q-card-section>

            <q-card-section>
                <q-option-group
                    v-model="selectedTicketIds"
                    type="checkbox"
                    :options="ticketOptions"
                />
            </q-card-section>

            <q-card-actions align="right">
                <q-btn v-close-popup flat no-caps :label="t('common.cancel')" />
                <q-btn
                    v-close-popup
                    color="primary"
                    no-caps
                    :disable="selectedTicketIds.length === 0"
                    :label="t('programsControl.checkInCount', { count: selectedTicketIds.length })"
                    @click="emit('confirm', selectedTicketIds)"
                />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ControlPanelBookingTicketRow } from '../../utilities/control-panel-manifest';

const props = defineProps<{
    tickets: ControlPanelBookingTicketRow[];
    ticketTypeTitlesById: Readonly<Record<string, string>>;
}>();

const emit = defineEmits<{
    confirm: [ticketIds: string[]];
}>();

const open = defineModel<boolean>('open', { required: true });

const { t } = useI18n();

const selectedTicketIds = ref<string[]>([]);

const ticketOptions = computed(() =>
    props.tickets.map((ticket) => {
        const typeTitle = props.ticketTypeTitlesById[ticket.ticket_type_id ?? ''] ?? '';
        return {
            value: ticket.id,
            label: typeTitle.length > 0 ? `${ticket.name} · ${typeTitle}` : ticket.name,
        };
    }),
);

watch(open, (isOpen) => {
    if (isOpen) {
        selectedTicketIds.value = props.tickets.map((ticket) => ticket.id);
    }
});
</script>
