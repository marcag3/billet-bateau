<template>
    <q-item>
        <q-item-section>
            <div class="row items-center no-wrap w-full">
                <div class="col flex flex-col no-wrap justify-center min-h-11 wrap-break-word"
                    :class="opensBooking && 'cursor-pointer'" @click="onNameClick">
                    <div class="text-body1">
                        <q-icon v-if="mark === 'present'" name="check" color="positive" size="xs" />
                        <q-icon v-else-if="mark != null" :name="MARKS[mark].icon" :color="MARKS[mark].color" size="xs"
                            role="img" :title="t(MARKS[mark].label)" :aria-label="t(MARKS[mark].label)" />
                        <span :class="{ 'text-primary': opensBooking, 'text-strike': struck }">{{ name }}</span>
                    </div>
                    <div v-if="ticketType" class="text-caption text-grey-9">{{ ticketType }}</div>
                </div>
                <q-btn v-if="boardLabel" round unelevated color="primary" icon="how_to_reg"
                    class="min-h-11! min-w-11! q-ml-sm" :aria-label="boardLabel" @click="emit('board')" />
                <AppMoreActionsMenu v-if="removeLabel" class="q-ml-sm"
                    :name="t('programsControl.moreActionsName', { name })">
                    <q-item clickable class="text-negative" @click="emit('remove')">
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
import { useI18n } from 'vue-i18n';
import type { ManifestMark } from '../../utilities/control-panel-manifest';
import AppMoreActionsMenu from '../ui/AppMoreActionsMenu.vue';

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
    ticketType?: string;
    /** Names of the actions. An action without a name is not shown. Removing is in the « more actions » menu. */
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
