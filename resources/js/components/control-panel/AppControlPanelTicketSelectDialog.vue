<template>
    <q-dialog
        v-model="open"
        aria-labelledby="ticket-select-title"
        :aria-describedby="notice || message ? 'ticket-select-message' : undefined"
        @show="isShown = true"
    >
        <q-card style="min-width: 320px; max-width: 480px">
            <q-card-section>
                <h2 id="ticket-select-title" class="text-h6 m-0">{{ title }}</h2>
            </q-card-section>

            <q-card-section v-if="notice || message" class="q-pt-none">
                <div id="ticket-select-message">
                    <div v-if="notice" class="text-body1 text-weight-medium">{{ notice }}</div>
                    <div v-if="message" class="text-body2">{{ message }}</div>
                </div>
            </q-card-section>

            <q-card-section class="scroll" style="max-height: 50vh">
                <q-option-group
                    v-model="selectedTicketIds"
                    type="checkbox"
                    :options="ticketOptions"
                />
            </q-card-section>

            <q-card-actions align="right">
                <q-btn
                    v-close-popup
                    flat
                    no-caps
                    class="min-h-11!"
                    :data-autofocus="notice ? true : undefined"
                    :label="cancelLabel"
                />
                <q-btn
                    v-close-popup
                    color="primary"
                    no-caps
                    class="min-h-11!"
                    :disable="selectedTicketIds.length === 0 || (Boolean(notice) && !isShown)"
                    :label="confirmLabel(selectedTicketIds.length)"
                    @click="emit('confirm', selectedTicketIds)"
                />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ControlPanelBookingTicketRow } from '../../utilities/control-panel-manifest';

const props = defineProps<{
    title: string;
    message?: string;
    /** What to read before confirming, in bold. The focus then starts on the button that gives up. */
    notice?: string;
    confirmLabel: (count: number) => string;
    cancelLabel: string;
    tickets: ControlPanelBookingTicketRow[];
    ticketTypeTitlesById: Readonly<Record<string, string>>;
}>();

const emit = defineEmits<{
    confirm: [ticketIds: string[]];
}>();

const open = defineModel<boolean>('open', { required: true });

const selectedTicketIds = ref<string[]>([]);

/** False while the dialog opens: the second tap of a double tap could land on the button that confirms. */
const isShown = ref(false);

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
        isShown.value = false;
        selectedTicketIds.value = props.tickets.map((ticket) => ticket.id);
    }
});
</script>
