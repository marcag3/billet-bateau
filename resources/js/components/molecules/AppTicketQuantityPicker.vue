<template>
    <div v-if="ticketTypeOptions.length === 0" class="text-body1 text-grey-9">
        {{ t('publicBooking.noTicketTypes') }}
    </div>
    <div v-else class="column gap-4">
        <div v-for="tt in ticketTypeOptions" :key="`tt-${String(tt.id)}`" class="md:px-6">
            <div class="row no-wrap items-center justify-between gap-2">
                <div class="min-w-0 wrap-break-word">
                    <div class="text-subtitle1 text-weight-medium">{{ tt.title }}</div>
                    <div class="text-caption text-grey-9">{{ formatTicketTypePrice(tt) }}</div>
                </div>
                <div class="row no-wrap items-center shrink-0">
                    <!-- `aria-disabled` and not `disable`: a disabled button loses the focus of the keyboard. -->
                    <q-btn
                        round
                        dense
                        flat
                        color="primary"
                        icon="remove"
                        class="min-h-11! min-w-11!"
                        :class="{ disabled: getTicketQuantity(tt.id) === 0 }"
                        :ripple="getTicketQuantity(tt.id) > 0"
                        :aria-disabled="getTicketQuantity(tt.id) === 0 || undefined"
                        :aria-label="t('publicBooking.removeTicket', { type: tt.title })"
                        @click="decrementTicketQuantity(tt.id)"
                    />
                    <q-input
                        v-bind="{ inputmode: 'numeric' }"
                        class="w-20"
                        dense
                        outlined
                        hide-bottom-space
                        no-error-icon
                        type="number"
                        min="0"
                        :max="maxQuantities?.[String(tt.id)]"
                        :model-value="getTicketQuantity(tt.id)"
                        :error="getTicketErrorMessage(tt.id) !== ''"
                        :aria-label="t('publicBooking.ticketQuantity', { type: tt.title })"
                        :aria-describedby="getTicketMessage(tt.id) === '' ? undefined : messageId(tt.id)"
                        input-class="text-center"
                        @update:model-value="setTicketQuantity(tt.id, $event)"
                        @focus="selectQuantity"
                        @blur="markTicketTouched(tt.id)"
                    />
                    <q-btn
                        round
                        dense
                        flat
                        color="primary"
                        icon="add"
                        class="min-h-11! min-w-11!"
                        :class="{ disabled: isIncreaseBlocked(tt.id) }"
                        :ripple="!isIncreaseBlocked(tt.id)"
                        :aria-disabled="isIncreaseBlocked(tt.id) || undefined"
                        :aria-label="t('publicBooking.addTicket', { type: tt.title })"
                        :aria-describedby="increaseBlockId(tt.id)"
                        @click="incrementTicketQuantity(tt.id)"
                    />
                </div>
            </div>
            <div
                :id="messageId(tt.id)"
                role="status"
                class="text-caption text-right"
                :class="getTicketErrorMessage(tt.id) === '' ? 'text-grey-9' : 'text-negative'"
            >
                {{ getTicketMessage(tt.id) }}
            </div>
        </div>
        <div :id="totalLimitMessageId" role="status" class="text-caption text-right text-grey-9 md:px-6">
            {{ totalLimitMessage }}
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import type { BookingTicketTypeOption } from '../../models/public-booking/public-booking.types';
import { normalizePublicBookingTicketQuantity } from '../../utilities/public-booking-validation';

type TicketTypeId = BookingTicketTypeOption['id'];

const props = withDefaults(
    defineProps<{
        ticketTypeOptions: BookingTicketTypeOption[];
        formatTicketTypePrice: (tt: BookingTicketTypeOption) => string;
        /** By ticket type id. Each one shows once its type was changed or left, unless `showErrors` is set. */
        ticketErrors?: Record<string, string>;
        showErrors?: boolean;
        /** Most tickets that can be chosen, by ticket type id. More cannot be typed. */
        maxQuantities?: Record<string, number>;
        /** Why no more tickets of a type can be added, by ticket type id. */
        maximumReasons?: Record<string, string>;
        /** Seats free on the trip, for all the types together. No limit without it. */
        freeSeats?: number | null;
        /** Most tickets that the trip accepts in one booking, for all the types together. No limit without it. */
        maxPerBooking?: number | null;
    }>(),
    {
        ticketErrors: () => ({}),
        showErrors: false,
        maxQuantities: undefined,
        maximumReasons: () => ({}),
        freeSeats: null,
        maxPerBooking: null,
    },
);

const ticketQuantities = defineModel<Record<string, number>>('ticketQuantities', { required: true });
const touchedTicketTypes = ref<Record<string, boolean>>({});

const { t } = useI18n();

const pickerId = useId();
const totalLimitMessageId = `${pickerId}-total`;

const messageId = (ticketTypeId: TicketTypeId): string => `${pickerId}-${ticketTypeId}`;

const markTicketTouched = (ticketTypeId: TicketTypeId): void => {
    const key = String(ticketTypeId);
    touchedTicketTypes.value[key] = true;
};

const getTicketErrorMessage = (ticketTypeId: TicketTypeId): string => {
    const key = String(ticketTypeId);
    if (!props.showErrors && touchedTicketTypes.value[key] !== true) {
        return '';
    }

    return props.ticketErrors[key] ?? '';
};

const getTicketMessage = (ticketTypeId: TicketTypeId): string =>
    getTicketErrorMessage(ticketTypeId) || (props.maximumReasons[ticketTypeId] ?? '');

const getTicketQuantity = (ticketTypeId: TicketTypeId): number =>
    normalizePublicBookingTicketQuantity(ticketQuantities.value[String(ticketTypeId)] ?? 0);

const getMaxQuantity = (ticketTypeId: TicketTypeId): number =>
    props.maxQuantities?.[String(ticketTypeId)] ?? Infinity;

/** Why no ticket of any type can be added, empty while one can. */
const totalLimitMessage = computed((): string => {
    const total = props.ticketTypeOptions.reduce((sum, { id }) => sum + getTicketQuantity(id), 0);
    if (props.freeSeats !== null && total >= props.freeSeats) {
        return t(props.freeSeats === 0 ? 'programsControl.capacityFull' : 'publicBooking.noMoreSeats');
    }
    if (props.maxPerBooking !== null && total >= props.maxPerBooking) {
        return t('publicBooking.maxPerBooking', { max: String(props.maxPerBooking) });
    }
    return '';
});

const isIncreaseBlocked = (ticketTypeId: TicketTypeId): boolean =>
    totalLimitMessage.value !== '' ||
    props.maximumReasons[ticketTypeId] !== undefined ||
    getTicketQuantity(ticketTypeId) >= getMaxQuantity(ticketTypeId);

/** Id of the text that says why « + » is off. */
const increaseBlockId = (ticketTypeId: TicketTypeId): string | undefined => {
    if (props.maximumReasons[ticketTypeId] !== undefined) {
        return messageId(ticketTypeId);
    }
    return totalLimitMessage.value !== '' ? totalLimitMessageId : undefined;
};

const incrementTicketQuantity = (ticketTypeId: TicketTypeId): void => {
    if (isIncreaseBlocked(ticketTypeId)) {
        return;
    }
    const key = String(ticketTypeId);
    ticketQuantities.value[key] = getTicketQuantity(ticketTypeId) + 1;
    markTicketTouched(ticketTypeId);
};

const decrementTicketQuantity = (ticketTypeId: TicketTypeId): void => {
    const key = String(ticketTypeId);
    ticketQuantities.value[key] = Math.max(0, getTicketQuantity(ticketTypeId) - 1);
    markTicketTouched(ticketTypeId);
};

const setTicketQuantity = (ticketTypeId: TicketTypeId, value: number | string | null): void => {
    ticketQuantities.value[String(ticketTypeId)] = Math.min(
        normalizePublicBookingTicketQuantity(value),
        getMaxQuantity(ticketTypeId),
    );
};

/** So that a typed number replaces the one there: « 3 » after « 1 » must not give « 13 ». */
function selectQuantity(event: Event): void {
    if (event.target instanceof HTMLInputElement) {
        event.target.select();
    }
}
</script>
