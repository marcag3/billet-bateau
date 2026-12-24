<template>
    <q-item>
        <q-item-section>
            <div class="row items-center no-wrap w-full">
                <component :is="opensBooking ? 'button' : 'div'" v-bind="nameButtonAttrs"
                    class="col flex flex-col no-wrap justify-center min-h-11 text-left wrap-break-word"
                    v-on="opensBooking ? { click: () => emit('open-booking') } : {}">
                    <span class="block text-body1">
                        <q-icon v-if="mark != null" :name="MARKS[mark].icon" :color="MARKS[mark].color" size="xs"
                            :title="t(MARKS[mark].label)" />
                        <span :class="{ 'text-primary': opensBooking, 'text-strike': struck }">{{ name }}</span>
                        <!-- Quasar hides its icons from screen readers, whatever their label. -->
                        <span v-if="mark != null" class="sr-only">, {{ t(MARKS[mark].label) }}</span>
                    </span>
                    <span v-if="ticketType" class="block text-caption text-grey-9">
                        <span class="sr-only">, </span>{{ ticketType }}
                    </span>
                    <span v-if="opensBooking" class="sr-only">
                        , {{ forDeparture(t('programsControl.openBooking')) }}
                    </span>
                </component>
                <q-btn v-if="boardLabel" round unelevated color="primary" icon="how_to_reg"
                    class="min-h-11! min-w-11! q-ml-sm" :aria-label="forDeparture(boardLabel)" @click="emit('board')" />
                <AppMoreActionsMenu v-if="removeLabel" class="q-ml-sm"
                    :name="forDeparture(t('programsControl.moreActionsName', { name }))">
                    <q-item clickable class="text-negative" :aria-label="forDeparture(removeLabel)" @click="emit('remove')">
                        <q-item-section avatar>
                            <q-icon name="person_remove" />
                        </q-item-section>
                        <q-item-section>{{ removeLabel }}</q-item-section>
                    </q-item>
                </AppMoreActionsMenu>
            </div>
            <slot />
        </q-item-section>
    </q-item>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ManifestMark } from '../../utilities/control-panel-manifest';
import AppMoreActionsMenu from '../ui/AppMoreActionsMenu.vue';

const MARKS: Readonly<Record<ManifestMark, { icon: string; color: string; label: string }>> = {
    present: { icon: 'check', color: 'positive', label: 'programsControl.present' },
    absent: { icon: 'person_off', color: 'grey-8', label: 'programsControl.absent' },
    released: { icon: 'event_seat', color: 'grey-7', label: 'programsControl.seatReleased' },
    awaitingConfirmation: {
        icon: 'mark_email_unread',
        color: 'orange-10',
        label: 'programsControl.awaitingConfirmation',
    },
    attendanceConfirmed: {
        icon: 'thumb_up',
        color: 'primary',
        label: 'programsControl.attendanceConfirmed',
    },
};

const props = defineProps<{
    name: string;
    mark: ManifestMark | null;
    struck: boolean;
    opensBooking?: boolean;
    ticketType?: string;
    /** Names of the actions. An action without a name is not shown. Removing is in the « more actions » menu. */
    boardLabel?: string;
    removeLabel?: string;
    /** The time of the departure, as a screen reader says it. */
    departure: string;
}>();

const emit = defineEmits<{
    'open-booking': [];
    board: [];
    remove: [];
}>();

const { t } = useI18n();

const nameButtonAttrs = computed(() =>
    props.opensBooking ? { type: 'button', class: 'cursor-pointer', 'data-focus-anchor': '' } : {},
);

function forDeparture(action: string): string {
    return t('programsControl.actionForDeparture', { action, departure: props.departure });
}
</script>
