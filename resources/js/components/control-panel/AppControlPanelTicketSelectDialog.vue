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
                <p role="status" class="text-body2 mb-0!" :class="isNobodyLeft ? 'mt-3!' : 'sr-only'">
                    {{ statusText }}
                </p>
            </q-card-section>

            <q-card-actions align="right">
                <q-btn
                    ref="cancelRef"
                    v-close-popup
                    flat
                    no-caps
                    class="min-h-11!"
                    :data-autofocus="notice ? true : undefined"
                    :label="cancelLabel"
                />
                <q-btn
                    ref="confirmRef"
                    v-close-popup
                    color="primary"
                    no-caps
                    class="min-h-11!"
                    :disable="isConfirmDisabled"
                    :label="confirmLabel(selectedTicketIds.length)"
                    @click="emit('confirm', selectedTicketIds)"
                />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import type { QBtn } from 'quasar';
import { computed, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ControlPanelBookingTicketRow } from '../../utilities/control-panel-manifest';

const props = defineProps<{
    title: string;
    message?: string;
    /** What to read before confirming, in bold. The focus then starts on the button that gives up. */
    notice?: string;
    confirmLabel: (count: number) => string;
    cancelLabel: string;
    tickets: ControlPanelBookingTicketRow[];
    /** By ticket id, why someone can no longer be chosen. They stay in the list, unticked. */
    blockedLabels?: Readonly<Record<string, string>>;
    ticketTypeTitlesById: Readonly<Record<string, string>>;
}>();

const { t } = useI18n();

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
        const blockedLabel = props.blockedLabels?.[ticket.id] ?? '';
        return {
            value: ticket.id,
            label: [ticket.name, typeTitle, blockedLabel].filter((part) => part.length > 0).join(' · '),
            disable: blockedLabel.length > 0,
        };
    }),
);

const isNobodyLeft = computed(
    () => ticketOptions.value.length > 0 && ticketOptions.value.every((option) => option.disable),
);

/** Read aloud when it changes. The list shows the same marks. */
const statusText = computed((): string =>
    isNobodyLeft.value
        ? t('programsControl.checkInNobodyLeft')
        : ticketOptions.value
              .filter((option) => option.disable)
              .map((option) => option.label)
              .join(', '),
);

watch(ticketOptions, (options) => {
    const blockedIds = options.filter((option) => option.disable).map((option) => option.value);
    selectedTicketIds.value = selectedTicketIds.value.filter((id) => !blockedIds.includes(id));
});

const isConfirmDisabled = computed(
    () => selectedTicketIds.value.length === 0 || (Boolean(props.notice) && !isShown.value),
);

const cancelRef = useTemplateRef<QBtn>('cancelRef');
const confirmRef = useTemplateRef<QBtn>('confirmRef');

// Before the update: a browser drops the focus of a button that becomes disabled.
watch(isConfirmDisabled, (isDisabled) => {
    if (isDisabled && confirmRef.value?.$el === document.activeElement) {
        (cancelRef.value?.$el as HTMLElement).focus();
    }
});

watch(open, (isOpen) => {
    if (isOpen) {
        isShown.value = false;
        selectedTicketIds.value = props.tickets.map((ticket) => ticket.id);
    }
});
</script>
