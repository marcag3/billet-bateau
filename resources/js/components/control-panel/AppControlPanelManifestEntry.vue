<template>
    <AppControlPanelManifestRow class="q-px-sm" :name="entry.name" :mark="mark" :struck="entry.people.every(isGone)"
        :opens-booking="entry.bookingId != null"
        :ticket-type="isGroup ? undefined : ticketTypeTitle(entry.people[0])" :board-label="boardLabel"
        :remove-label="removeLabel" :departure="departure" :is-other-day="isOtherDay" @open-booking="emit('open-booking')" @board="onBoard" @remove="onRemove">
        <q-btn v-if="isGroup" data-focus-anchor flat no-caps color="primary" padding="xs" class="min-h-11!"
            :icon-right="expanded ? 'expand_less' : 'expand_more'" :aria-expanded="expanded ? 'true' : 'false'"
            :aria-label="groupDetailsLabel"
            @click="expanded = !expanded">
            <span class="col text-left">{{ counts }}</span>
        </q-btn>
    </AppControlPanelManifestRow>

    <template v-if="isGroup && expanded">
        <AppControlPanelManifestRow v-for="person in entry.people" :key="person.key" class="bg-grey-2 q-mx-sm q-px-xs"
            :name="person.name" :mark="manifestPersonMark(person)" :struck="isGone(person)"
            :ticket-type="ticketTypeTitle(person)" :board-label="personBoardLabel(person)"
            :remove-label="personRemoveLabel(person)" :departure="departure" :is-other-day="isOtherDay" @board="onBoardPerson(person)"
            @remove="emit('remove-person', person)" />
    </template>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
    boardingLabel,
    manifestEntryBoarding,
    manifestEntryBoardLabel,
    manifestGroupMark,
    manifestPersonMark,
    manifestStateCounts,
    type ControlPanelBookingTicketRow,
    type ManifestEntry,
    type ManifestPerson,
} from '../../utilities/control-panel-manifest';
import AppControlPanelManifestRow from './AppControlPanelManifestRow.vue';

const props = defineProps<{
    entry: ManifestEntry;
    ticketTypeTitlesById: Readonly<Record<string, string>>;
    /** The time of the departure, as a screen reader says it. */
    departure: string;
    isOtherDay: boolean;
}>();

const emit = defineEmits<{
    'open-booking': [];
    'check-in': [tickets: ControlPanelBookingTicketRow[]];
    'remove-booking': [];
    'remove-person': [person: ManifestPerson];
}>();

const { t } = useI18n();

const expanded = ref(false);

const isGroup = computed(() => props.entry.people.length > 1);

const counts = computed(() => manifestStateCounts(props.entry.people, t).join(' · '));

const groupDetailsLabel = computed(() =>
    t('programsControl.actionForDeparture', {
        action: t('programsControl.groupDetails', { name: props.entry.name, summary: counts.value }),
        departure: props.departure,
    }),
);

const mark = computed(() =>
    isGroup.value
        ? manifestGroupMark(props.entry.people)
        : manifestPersonMark(props.entry.people[0]),
);

const boarding = computed(() => manifestEntryBoarding(props.entry));

const boardLabel = computed(() => manifestEntryBoardLabel(props.entry, t));

const canCancelBooking = computed(() => props.entry.bookingId !== null && props.entry.cancelBlock === null);

const removeLabel = computed(() => {
    if (canCancelBooking.value) {
        return t('programsControl.removeWalkInName', { name: props.entry.name });
    }
    return isGroup.value ? undefined : personRemoveLabel(props.entry.people[0]);
});

function isGone(person: ManifestPerson): boolean {
    return person.state === 'absent' || person.state === 'released';
}

function ticketTypeTitle(person: ManifestPerson): string | undefined {
    return props.ticketTypeTitlesById[person.ticketTypeId ?? ''];
}

function personBoardLabel(person: ManifestPerson): string | undefined {
    return person.canCheckIn ? boardingLabel(person.state === 'released', person.name, t) : undefined;
}

function personRemoveLabel(person: ManifestPerson): string | undefined {
    if (!person.canRemove) {
        return undefined;
    }
    return t(
        props.entry.bookingId == null
            ? 'programsControl.removePassengerName'
            : 'programsControl.undoCheckInName',
        { name: person.name },
    );
}

function onBoard(): void {
    if (boarding.value != null) {
        emit('check-in', boarding.value.tickets);
    }
}

function onBoardPerson(person: ManifestPerson): void {
    if (person.ticket != null) {
        emit('check-in', [person.ticket]);
    }
}

function onRemove(): void {
    if (canCancelBooking.value) {
        emit('remove-booking');
    } else {
        emit('remove-person', props.entry.people[0]);
    }
}
</script>
