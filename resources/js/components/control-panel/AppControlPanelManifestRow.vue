<template>
    <q-item>
        <q-item-section>
            <div class="row items-center no-wrap w-full">
                <slot name="toggle" />
                <q-icon v-if="mark === 'present'" name="check" color="positive" size="xs" />
                <q-icon v-else-if="mark != null" :name="MARKS[mark].icon" :color="MARKS[mark].color" size="xs"
                    role="img" :title="t(MARKS[mark].label)" :aria-label="t(MARKS[mark].label)" />
                <div class="col wrap-break-word">
                    <span class="text-body1" :class="{
                        'cursor-pointer text-primary': opensBooking,
                        'text-strike': struck,
                    }" @click="onNameClick">{{ name }}</span>
                    <span v-for="count in counts" :key="count" class="text-body2">
                        · <span class="text-no-wrap">{{ count }}</span>
                    </span>
                    <div v-if="ticketType" class="text-caption text-grey-9">{{ ticketType }}</div>
                </div>
                <div v-if="boardLabel" class="col-auto">
                    <q-btn flat dense round color="primary" icon="how_to_reg" size="sm" :aria-label="boardLabel"
                        @click="emit('board')" />
                </div>
                <div v-if="removeLabel" class="col-auto">
                    <q-btn flat dense round color="negative" icon="person_remove" size="sm" :aria-label="removeLabel"
                        @click="emit('remove')" />
                </div>
            </div>
        </q-item-section>
    </q-item>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import type { ManifestMark } from '../../utilities/control-panel-manifest';

/** The present mark has no text, so it is not in this list. */
const MARKS: Readonly<
    Record<Exclude<ManifestMark, 'present'>, { icon: string; color: string; label: string }>
> = {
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
    /** « 3 présents », « 2 en attente »: how many people of a group are in each state. */
    counts?: string[];
    ticketType?: string;
    /** Names of the buttons. A button without a name is not shown. */
    boardLabel?: string;
    removeLabel?: string;
}>();

const emit = defineEmits<{
    'open-booking': [];
    board: [];
    remove: [];
}>();

const { t } = useI18n();

function onNameClick(): void {
    if (props.opensBooking) {
        emit('open-booking');
    }
}
</script>
