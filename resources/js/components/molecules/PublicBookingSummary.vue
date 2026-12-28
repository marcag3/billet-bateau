<template>
    <div>
        <q-card-section v-if="hasProductDetails" class="pb-0! wrap-anywhere">
            <q-img
                v-if="productBannerUrl != null"
                :src="productBannerUrl"
                :alt="booking.productName"
                height="180px"
                fit="cover"
                class="rounded-borders mb-3"
            />
            <div v-if="booking.productName" class="text-subtitle1 text-weight-medium text-dark">
                {{ booking.productName }}
            </div>
            <p
                v-if="booking.productDescription"
                class="text-body2 text-dark mb-0!"
            >
                {{ booking.productDescription }}
            </p>
        </q-card-section>

        <q-list :dense="isCompact" :separator="!isCompact" :class="isCompact ? 'text-left' : 'px-2'">
            <q-item v-for="row in rows" :key="row.key" :class="{ 'min-h-0! px-0! py-0.5!': isCompact }">
                <q-item-section :role="row.key === 'total' && announcesTotal ? 'status' : undefined"
                    :class="{ 'flex-row! flex-nowrap! justify-start! items-baseline gap-x-2': isCompact }">
                    <q-item-label class="text-caption text-weight-medium text-grey-9"
                        :class="{ 'w-20 shrink-0': isCompact }">
                        {{ row.label }}
                    </q-item-label>
                    <q-item-label class="text-dark mt-0! wrap-anywhere"
                        :class="[row.key === 'reference' ? 'text-caption break-all' : isCompact ? 'text-body2' : 'text-body1',
                                 { 'text-weight-bold': row.key === 'total' }]">
                        {{ row.value }}
                        <a v-if="row.key === 'address' && booking.mapUrl" :href="booking.mapUrl" target="_blank"
                            rel="noopener noreferrer" class="text-primary underline whitespace-nowrap">{{ t('publicBookingSummary.seeOnMap') }}</a>
                    </q-item-label>
                </q-item-section>
            </q-item>
        </q-list>
        <p v-if="hasSomethingToPay" class="text-body2 text-dark mb-0! mt-1!" :class="isCompact ? 'text-left' : 'px-4'">
            {{ t('publicBookingSummary.payOnSite') }}
        </p>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { PublicBookingPreview } from '../../composables/usePublicBookingPreview';
import { formatFullDeparture } from '../../utilities/program-timezone-datetime';
import { pickTripBannerUrl } from '../../utilities/public-booking-trip-display';
import {
    formatBookingTotal,
    formatTicketTotal,
    isPaymentDue,
    totalOfChosenTickets,
    type BookingTotal,
    type PricedTicketType,
} from '../../utilities/ticket-type-display';

const props = defineProps<{
    /** Before the booking exists, only its trip and its tickets are known. A line without a value is left out. */
    booking: Pick<PublicBookingPreview, 'productName' | 'departureAt' | 'timezone' | 'ticketSummary'> &
        Partial<PublicBookingPreview>;
    /** What the guest chose so far, before the booking exists. Null shows « — »: the trip does not take these tickets. */
    price?: {
        ticketTypes: readonly (PricedTicketType & { id: string })[];
        quantities: Readonly<Record<string, number>>;
    } | null;
    /** Of a booking that exists. Without it, no total is shown. */
    total?: BookingTotal | null;
    /** On one line each, without the image and the description of the product. */
    isCompact?: boolean;
    /** Where the guest changes the tickets: a screen reader then reads each new total. */
    announcesTotal?: boolean;
}>();

const { t, locale } = useI18n();

const productBannerUrl = computed((): string | null =>
    pickTripBannerUrl({
        product_banner_url: props.booking.productBannerUrl,
        boat_type_banner_url: props.booking.boatTypeBannerUrl,
    }),
);

const hasProductDetails = computed(
    (): boolean =>
        !props.isCompact
        && (props.booking.productName.length > 0
            || (props.booking.productDescription ?? '').length > 0
            || productBannerUrl.value != null),
);

const departure = computed((): string =>
    formatFullDeparture(props.booking.departureAt, props.booking.timezone, String(locale.value)),
);

const totalText = computed((): string => {
    if (props.price === null) {
        return '—';
    }
    if (props.price !== undefined) {
        return formatTicketTotal(props.price.ticketTypes, props.price.quantities, String(locale.value), t);
    }
    return props.total == null ? '' : formatBookingTotal(props.total, String(locale.value), t);
});

const hasSomethingToPay = computed((): boolean => {
    if (props.price === null) {
        return false;
    }
    const total =
        props.price === undefined ? props.total : totalOfChosenTickets(props.price.ticketTypes, props.price.quantities);
    return total != null && isPaymentDue(total);
});

const rows = computed((): { key: string; label: string; value: string }[] =>
    [
        { key: 'program', label: t('publicBookingSummary.programLabel'), value: props.booking.programName ?? '' },
        { key: 'trip', label: t('publicBookingSummary.tripLabel'), value: props.isCompact ? props.booking.productName : '' },
        { key: 'departure', label: t('publicBookingSummary.departureLabel'), value: departure.value },
        { key: 'address', label: t('publicBookingSummary.addressLabel'), value: props.booking.address ?? '' },
        { key: 'tickets', label: t('publicBookingSummary.ticketsLabel'), value: props.booking.ticketSummary },
        { key: 'reference', label: t('publicBookingSummary.referenceLabel'), value: props.booking.id ?? '' },
        { key: 'total', label: t('publicBookingSummary.totalLabel'), value: totalText.value },
    ].filter(({ value }) => value.length > 0),
);
</script>
