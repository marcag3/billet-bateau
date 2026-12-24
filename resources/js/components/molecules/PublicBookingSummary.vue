<template>
    <q-card-section v-if="hasProductSummary" class="pb-0">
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
            class="text-body2 text-dark mb-0"
            :class="{ 'mt-2': booking.productName.length > 0 }"
        >
            {{ booking.productDescription }}
        </p>
    </q-card-section>

    <q-list separator class="px-2">
        <q-item>
            <q-item-section>
                <q-item-label class="text-caption text-weight-medium text-grey-9">
                    {{ t('publicBookingSummary.programLabel') }}
                </q-item-label>
                <q-item-label class="text-body1 text-dark">{{ booking.programName }}</q-item-label>
            </q-item-section>
        </q-item>
        <q-item>
            <q-item-section>
                <q-item-label class="text-caption text-weight-medium text-grey-9">
                    {{ t('publicBookingSummary.departureLabel') }}
                </q-item-label>
                <q-item-label class="text-body1 text-dark whitespace-pre-line">
                    {{ departureLabel }}
                </q-item-label>
            </q-item-section>
        </q-item>
        <q-item>
            <q-item-section>
                <q-item-label class="text-caption text-weight-medium text-grey-9">
                    {{ t('publicBookingSummary.ticketsLabel') }}
                </q-item-label>
                <q-item-label class="text-body1 text-dark">{{ booking.ticketSummary }}</q-item-label>
            </q-item-section>
        </q-item>
        <q-item>
            <q-item-section>
                <q-item-label class="text-caption text-weight-medium text-grey-9">
                    {{ t('publicBookingSummary.referenceLabel') }}
                </q-item-label>
                <q-item-label class="text-body2 text-dark text-break-all">{{ booking.id }}</q-item-label>
            </q-item-section>
        </q-item>
    </q-list>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { PublicBookingPreview } from '../../composables/usePublicBookingPreview';
import { formatDepartureLabel } from '../../utilities/program-timezone-datetime';
import { pickTripBannerUrl } from '../../utilities/public-booking-trip-display';

const props = defineProps<{
    booking: PublicBookingPreview;
}>();

const { t, locale } = useI18n();

const productBannerUrl = computed((): string | null =>
    pickTripBannerUrl({
        product_banner_url: props.booking.productBannerUrl,
        boat_type_banner_url: props.booking.boatTypeBannerUrl,
    }),
);

const hasProductSummary = computed(
    (): boolean =>
        props.booking.productName.length > 0
        || props.booking.productDescription.length > 0
        || productBannerUrl.value != null,
);

const departureLabel = computed((): string =>
    props.booking.departureAt.trim().length === 0
        ? '—'
        : formatDepartureLabel(props.booking.departureAt, props.booking.timezone, String(locale.value)),
);
</script>
