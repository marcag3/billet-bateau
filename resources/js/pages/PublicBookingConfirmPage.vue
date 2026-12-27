<template>
    <q-page class="max-w-[560px] mx-auto p-4">
        <div v-if="loading && !isLoadFailed" class="row justify-center p-8">
            <q-spinner color="primary" size="48px" />
        </div>

        <q-card v-else-if="preview !== null" flat bordered class="bg-white">
            <q-card-section class="row items-center gap-3 pb-2!">
                <q-icon
                    :name="confirmed ? 'check_circle' : 'event_available'"
                    :color="confirmed ? 'positive' : 'primary'"
                    size="32px"
                />
                <h1 class="text-h5 text-weight-bold text-dark mb-0">
                    {{ title }}
                </h1>
            </q-card-section>

            <q-separator />

            <PublicBookingSummary :booking="preview" />

            <q-card-section class="column gap-3 pt-2!">
                <AppAlertBanner v-if="errorMessage" variant="error" class="mb-0">
                    {{ errorMessage }}
                </AppAlertBanner>

                <AppArrivalNotice :departure-at="preview.departureAt" :timezone="preview.timezone" />

                <q-btn
                    v-if="!confirmed"
                    color="positive"
                    no-caps
                    class="full-width"
                    :label="t('publicBookingConfirm.confirmButton')"
                    :loading="isSubmitting"
                    @click="onConfirm"
                    @vue:before-unmount="({ el }) => moveFocusToPageTitle(el as HTMLElement)"
                />
                <q-btn
                    flat
                    no-caps
                    color="negative"
                    class="full-width"
                    :label="t('publicBookingConfirm.cancelButton')"
                    :disable="isSubmitting"
                    :to="{ name: 'public.booking.cancel', params: { token } }"
                />
            </q-card-section>
        </q-card>

        <PublicErrorCard v-else :message="errorMessage" :can-retry="isLoadFailed" :is-retrying="loading" show-bookings
            @retry="loadPreview" />
    </q-page>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import AppArrivalNotice from '../components/molecules/AppArrivalNotice.vue';
import PublicBookingSummary from '../components/molecules/PublicBookingSummary.vue';
import PublicErrorCard from '../components/molecules/PublicErrorCard.vue';
import AppAlertBanner from '../components/ui/AppAlertBanner.vue';
import {
    confirm as confirmAttendance,
    show as confirmPreview,
} from '../actions/App/Http/Controllers/Api/PublicBookingAttendanceController';
import { usePublicBookingPreview } from '../composables/usePublicBookingPreview';
import { usePublicPageTitle } from '../composables/usePublicPageTitle';
import { postPublicJson, PublicApiRequestError } from '../services/publicApi';
import { moveFocusToPageTitle } from '../utilities/focus-after-removal';

const { t } = useI18n();
const route = useRoute();

const isSubmitting = ref(false);

const token = computed(() => String(route.params.token ?? '').trim());

const { loading, isLoadFailed, errorMessage, preview, loadPreview } = usePublicBookingPreview({
    token,
    previewUrl: (tkn) => confirmPreview.url(tkn),
    reasonToMessage,
    loadFailedMessage: () => t('publicBookingConfirm.loadFailed'),
});

const confirmed = computed((): boolean => preview.value?.attendanceConfirmed === true);
const title = computed(() => t(confirmed.value ? 'publicBookingConfirm.successTitle' : 'publicBookingConfirm.title'));
usePublicPageTitle(() => title.value);

function reasonToMessage(reason: string): string {
    switch (reason) {
        case 'past_departure':
            return t('publicBookingConfirm.pastDeparture');
        case 'past_deadline':
            return t('publicBookingConfirm.pastDeadline');
        case 'checked_in':
            return t('publicBookingConfirm.checkedIn');
        case 'voyage_started':
            return t('publicBookingConfirm.voyageStarted');
        default:
            return t('publicBookingConfirm.invalidLink');
    }
}

async function onConfirm(): Promise<void> {
    if (preview.value === null) {
        return;
    }

    errorMessage.value = '';
    isSubmitting.value = true;

    try {
        await postPublicJson(confirmAttendance.url(token.value), {});
        preview.value = { ...preview.value, attendanceConfirmed: true };
    } catch (error) {
        errorMessage.value =
            error instanceof PublicApiRequestError && error.message.length > 0
                ? error.message
                : t('publicBookingConfirm.confirmFailed');
    } finally {
        isSubmitting.value = false;
    }
}
</script>
