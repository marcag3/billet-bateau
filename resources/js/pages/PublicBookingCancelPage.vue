<template>
    <q-page class="max-w-[560px] mx-auto p-4">
        <div v-if="loading && !isLoadFailed" class="row justify-center p-8">
            <q-spinner color="primary" size="48px" />
        </div>

        <q-card v-else-if="cancelled" flat bordered class="bg-white">
            <q-card-section class="column items-center text-center gap-3 py-8!">
                <q-icon name="check_circle" color="positive" size="52px" />
                <h1 class="text-h5 text-weight-bold text-dark mb-0">{{ t('publicBookingCancel.successTitle') }}</h1>
                <p class="text-body1 text-dark mb-0!">
                    {{ t('publicBookingCancel.successBody', { id: cancelled.id }) }}
                </p>
                <q-btn color="primary" no-caps class="min-h-11!" :label="t('publicBookingCancel.seeOtherTrips')"
                    :to="cancelled.otherTrips" />
            </q-card-section>
        </q-card>

        <q-card v-else-if="preview !== null" flat bordered class="bg-white">
            <q-card-section class="row items-center gap-3 pb-2!">
                <q-icon name="event_busy" color="negative" size="32px" />
                <h1 class="text-h5 text-weight-bold text-dark mb-0">{{ t('publicBookingCancel.title') }}</h1>
            </q-card-section>

            <q-separator />

            <PublicBookingSummary :booking="preview" />

            <q-card-section class="column gap-3 pt-2!">
                <AppAlertBanner v-if="errorMessage" variant="error" class="mb-0">
                    {{ errorMessage }}
                </AppAlertBanner>

                <AppAlertBanner variant="warning" class="mb-0">
                    {{ t('publicBookingCancel.confirmHint') }}
                </AppAlertBanner>

                <q-btn
                    color="negative"
                    no-caps
                    class="full-width"
                    :label="t('publicBookingCancel.confirmButton')"
                    :loading="isSubmitting"
                    @click="onConfirmCancel"
                    @vue:before-unmount="({ el }) => moveFocusToPageTitle(el as HTMLElement)"
                />
                <q-btn
                    flat
                    no-caps
                    color="primary"
                    class="full-width"
                    :label="t('publicBookingCancel.keepBooking')"
                    :disable="isSubmitting"
                    @click="onKeepBooking"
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
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router';
import PublicBookingSummary from '../components/molecules/PublicBookingSummary.vue';
import PublicErrorCard from '../components/molecules/PublicErrorCard.vue';
import AppAlertBanner from '../components/ui/AppAlertBanner.vue';
import {
    cancel as cancelBooking,
    show as cancelPreview,
} from '../actions/App/Http/Controllers/Api/PublicBookingCancelController';
import { usePublicBookingPreview } from '../composables/usePublicBookingPreview';
import { usePublicPageTitle } from '../composables/usePublicPageTitle';
import { postPublicJson, PublicApiRequestError } from '../services/publicApi';
import { moveFocusToPageTitle } from '../utilities/focus-after-removal';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

const isSubmitting = ref(false);
const cancelled = ref<{ id: string; otherTrips: RouteLocationRaw } | null>(null);
usePublicPageTitle(() => t(cancelled.value ? 'publicBookingCancel.successTitle' : 'publicBookingCancel.title'));

const token = computed(() => String(route.params.token ?? '').trim());

const { loading, isLoadFailed, errorMessage, preview, loadPreview } = usePublicBookingPreview({
    token,
    previewUrl: (tkn) => cancelPreview.url(tkn),
    reasonToMessage,
    loadFailedMessage: () => t('publicBookingCancel.loadFailed'),
});

function reasonToMessage(reason: string): string {
    if (reason === 'past_departure') {
        return t('publicBookingCancel.pastDeparture');
    }
    if (reason === 'checked_in') {
        return t('publicBookingCancel.checkedIn');
    }
    if (reason === 'voyage_started') {
        return t('publicBookingCancel.voyageStarted');
    }
    if (reason === 'seat_released') {
        return t('publicBookingCancel.seatReleased');
    }
    return t('publicBookingCancel.invalidLink');
}

function onKeepBooking(): void {
    if (window.history.length > 1) {
        router.back();
        return;
    }

    void router.push({ name: 'public.home' });
}

async function onConfirmCancel(): Promise<void> {
    if (preview.value === null) {
        return;
    }

    errorMessage.value = '';
    isSubmitting.value = true;

    try {
        const payload = (await postPublicJson(cancelBooking.url(token.value), {})) as {
            data?: Record<string, unknown>;
        };
        const data = payload.data ?? {};
        cancelled.value = {
            id: String(data.id ?? preview.value.id),
            otherTrips:
                data.program_slug != null
                    ? { name: 'public.program', params: { identifier: String(data.program_slug) } }
                    : { name: 'public.home' },
        };
    } catch (error) {
        if (error instanceof PublicApiRequestError) {
            errorMessage.value =
                error.message.length > 0 ? error.message : t('publicBookingCancel.cancelFailed');
        } else {
            errorMessage.value = t('publicBookingCancel.cancelFailed');
        }
    } finally {
        isSubmitting.value = false;
    }
}
</script>
