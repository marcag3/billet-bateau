<template>
    <q-card class="full-width" style="max-width: 560px;" flat bordered>
        <q-card-section class="column items-center text-center gap-2">
            <q-icon :name="look.icon" :color="look.color" size="52px" />
            <h2 id="booking-result-title" ref="titleRef" tabindex="-1" class="text-h5 text-weight-bold m-0! outline-none!"
                :aria-describedby="booking.was_already_made ? 'booking-already-made' : undefined">
                {{ t(look.title) }}
            </h2>
            <AppAlertBanner v-if="booking.was_already_made" variant="info" class="mb-0! full-width">
                <div id="booking-already-made">
                    <p class="mb-0!">{{ t('publicBooking.alreadyMade') }}</p>
                    <p v-if="isComing" class="mt-1! mb-0!">{{ t('publicBooking.alreadyMadeChange') }}</p>
                </div>
            </AppAlertBanner>
            <template v-if="status === 'pending'">
                <AppAlertBanner variant="warning" class="mb-0! full-width wrap-anywhere">
                    <p class="mb-1!">
                        {{ t('publicBooking.pendingBody', { email: booking.contact_email, time: holdDeadline }) }}
                    </p>
                    <p class="mb-0!">{{ t('publicBooking.junkMail') }}</p>
                </AppAlertBanner>
                <PublicBookingEmailHelp v-if="canChange" class="full-width mb-2" :email="booking.contact_email"
                    :pending-request="pendingRequest" :resend="resendEmail" :correct="correctAddress"
                    @refused="refresh" />
            </template>
            <p v-else-if="status !== 'confirmed'" class="text-body2 text-grey-9 mb-0!">{{ t(look.body) }}</p>
            <p v-else-if="booking.contact_email" class="text-body2 text-grey-9 wrap-anywhere">
                {{ t(look.body, { email: booking.contact_email }) }}
            </p>
            <PublicBookingSummary class="full-width" is-compact :booking="summary" :total="isComing ? booking.total : null" />
            <AppArrivalNotice v-if="isComing" class="full-width" :departure-at="summary.departureAt"
                :timezone="summary.timezone" />
            <q-btn color="primary" no-caps data-testid="book-another" :label="t('publicBooking.bookAnother')"
                @click="emit('bookAnother')" />
        </q-card-section>
    </q-card>
</template>

<script setup lang="ts">
import { computed, nextTick, toRef, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { toPublicBookingPreview } from '../../composables/usePublicBookingPreview';
import { usePublicBookingHold } from '../../composables/usePublicBookingHold';
import type { CreatedBookingPayload, PublicBookingStatus } from '../../models/public-booking/public-booking.types';
import { formatIsoInTimezone } from '../../utilities/program-timezone-datetime';
import AppArrivalNotice from '../molecules/AppArrivalNotice.vue';
import PublicBookingSummary from '../molecules/PublicBookingSummary.vue';
import AppAlertBanner from '../ui/AppAlertBanner.vue';
import PublicBookingEmailHelp from './PublicBookingEmailHelp.vue';

/** Last page of a booking, on the device that made it. */
const props = defineProps<{
    booking: CreatedBookingPayload;
    programTimezone: string;
}>();

const emit = defineEmits<{
    change: [CreatedBookingPayload];
    bookAnother: [];
}>();

type Look = { icon: string; color: string; title: string; body: string };

const LOOKS: Record<PublicBookingStatus, Look> = {
    pending: {
        icon: 'mark_email_unread',
        color: 'primary',
        title: 'publicBooking.pendingTitle',
        body: 'publicBooking.pendingBody',
    },
    confirmed: {
        icon: 'check_circle',
        color: 'positive',
        title: 'publicBooking.successTitle',
        body: 'publicBooking.successEmailSent',
    },
    expired: {
        icon: 'event_busy',
        color: 'negative',
        title: 'publicBooking.expiredTitle',
        body: 'publicBooking.expiredBody',
    },
    cancelled: {
        icon: 'event_busy',
        color: 'negative',
        title: 'publicBooking.cancelledTitle',
        body: 'publicBooking.cancelledBody',
    },
    trip_cancelled: {
        icon: 'event_busy',
        color: 'negative',
        title: 'publicBooking.tripCancelledTitle',
        body: 'publicBooking.tripCancelledBody',
    },
    departed: {
        icon: 'event_busy',
        color: 'negative',
        title: 'publicBooking.departedTitle',
        body: 'publicBooking.departedBody',
    },
};

const { t, locale } = useI18n();
const titleRef = useTemplateRef<HTMLElement>('titleRef');
const { canChange, pendingRequest, refresh, resendEmail, correctAddress } = usePublicBookingHold(
    toRef(props, 'booking'),
    (booking) => emit('change', booking),
);

const status = computed(
    (): PublicBookingStatus =>
        props.booking.status ?? (props.booking.confirmation_expires_at === null ? 'confirmed' : 'pending'),
);
const look = computed(() => LOOKS[status.value]);
const isComing = computed(() => status.value === 'pending' || status.value === 'confirmed');

/** The booking as the server knows it: its trip may have changed since the page loaded. */
const summary = computed(() => toPublicBookingPreview(props.booking.summary));

/** Local time until which the seats are held. */
const holdDeadline = computed((): string =>
    props.booking.confirmation_expires_at === null
        ? ''
        : formatIsoInTimezone(
              props.booking.confirmation_expires_at,
              props.programTimezone,
              String(locale.value) === 'fr' ? 'fr-CA' : String(locale.value),
              { timeStyle: 'short' },
          ),
);

/** The control that had the focus may be gone, and a screen reader has to hear the news. */
watch(status, async () => {
    await nextTick();
    titleRef.value?.focus({ preventScroll: true });
    titleRef.value?.scrollIntoView?.({ block: 'nearest' });
});
</script>
