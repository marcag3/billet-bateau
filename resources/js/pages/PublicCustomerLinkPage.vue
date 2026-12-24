<template>
    <q-page class="max-w-[560px] mx-auto p-4">
        <div v-if="isLoading" class="row justify-center p-8">
            <q-spinner color="primary" size="48px" />
        </div>

        <q-card v-else flat bordered class="bg-white">
            <template v-if="link !== null">
                <q-card-section class="row items-center gap-3 pb-2">
                    <q-icon :name="isDone ? 'check_circle' : 'mark_email_read'"
                        :color="isDone ? 'positive' : 'primary'" size="32px" />
                    <h1 class="text-h5 text-weight-bold text-dark mb-0">{{ title }}</h1>
                </q-card-section>

                <q-separator />

                <PublicBookingSummary v-if="link.booking !== null" :booking="link.booking" />

                <q-card-section class="column gap-3">
                    <AppAlertBanner v-if="errorMessage" variant="error" class="mb-0">
                        {{ errorMessage }}
                    </AppAlertBanner>
                    <p class="text-body1 mb-0!">
                        {{ t(isDone ? 'publicCustomerLink.signedInAs' : 'publicCustomerLink.willSignIn', { email: link.email }) }}
                    </p>
                    <AppArrivalNotice v-if="isDone && link.booking !== null" :departure-at="link.booking.departureAt"
                        :timezone="link.booking.timezone" />
                    <q-btn v-if="!isDone" color="positive" no-caps class="full-width" data-testid="use-link"
                        :label="t(link.booking !== null ? 'publicCustomerLink.confirmButton' : 'publicCustomerLink.signInButton')"
                        :loading="isSubmitting" @click="onUse" />
                    <q-btn v-else color="primary" no-caps class="full-width"
                        :label="t('publicCustomerLink.seeBookings')" :to="{ name: 'public.customer.bookings' }" />
                </q-card-section>
            </template>

            <q-card-section v-else class="column items-center text-center gap-3 py-8">
                <q-icon :name="reason === 'already_confirmed' ? 'check_circle' : 'error_outline'"
                    :color="reason === 'already_confirmed' ? 'positive' : 'negative'" size="48px" />
                <p class="text-body1 mb-0!">{{ errorMessage }}</p>
                <q-btn color="primary" no-caps
                    :label="t(offersNewLink ? 'publicCustomerLink.askNewLink' : 'publicCustomerLink.seePrograms')"
                    :to="{ name: offersNewLink ? 'public.customer.login' : 'public.home' }" />
            </q-card-section>
        </q-card>
    </q-page>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import {
    preview as previewLink,
    use as consumeLink,
} from '../actions/App/Http/Controllers/Api/CustomerLinkController';
import AppArrivalNotice from '../components/molecules/AppArrivalNotice.vue';
import PublicBookingSummary from '../components/molecules/PublicBookingSummary.vue';
import AppAlertBanner from '../components/ui/AppAlertBanner.vue';
import { useCustomerSession } from '../composables/useCustomerSession';
import { toPublicBookingPreview, type PublicBookingPreview } from '../composables/usePublicBookingPreview';
import { postPublicJson, PublicApiRequestError } from '../services/publicApi';

/**
 * Landing page of the links sent to customers. Opening it only reads: mail filters open links on their
 * own, so the link is used when the customer presses the button.
 */
const REASON_KEYS: Record<string, string> = {
    already_confirmed: 'publicCustomerLink.alreadyConfirmed',
    booking_expired: 'publicCustomerLink.bookingExpired',
    departed: 'publicCustomerLink.departed',
    expired: 'publicCustomerLink.linkExpired',
    used: 'publicCustomerLink.linkUsed',
};

type LinkPreview = { email: string; booking: PublicBookingPreview | null };

const { t } = useI18n();
const route = useRoute();
const { setFromPayload } = useCustomerSession();

const isLoading = ref(true);
const isSubmitting = ref(false);
const isDone = ref(false);
const link = ref<LinkPreview | null>(null);
const reason = ref('');
const errorMessage = ref('');

/** After the `#`, which the browser never sends to the server. */
const token = computed(() => route.hash.replace(/^#/, ''));

const title = computed(() => {
    if (link.value?.booking == null) {
        return t(isDone.value ? 'publicCustomerLink.signedInTitle' : 'publicCustomerLink.signInTitle');
    }
    return t(isDone.value ? 'publicCustomerLink.confirmedTitle' : 'publicCustomerLink.confirmTitle');
});

const offersNewLink = computed(() => reason.value === 'expired' || reason.value === 'used');

function refuse(refusal: string): void {
    link.value = null;
    reason.value = refusal;
    errorMessage.value = t(REASON_KEYS[refusal] ?? 'publicCustomerLink.invalidLink');
}

async function load(): Promise<void> {
    isLoading.value = true;
    isDone.value = false;
    errorMessage.value = '';

    try {
        if (token.value.length === 0) {
            refuse('invalid');
            return;
        }

        const payload = (await postPublicJson(previewLink.url(), { token: token.value })) as {
            valid?: boolean;
            reason?: string;
            data?: { email: string; booking: Record<string, unknown> | null };
        };

        if (payload.valid !== true || payload.data == null) {
            refuse(String(payload.reason ?? 'invalid'));
            return;
        }

        const { email, booking } = payload.data;
        link.value = { email, booking: booking === null ? null : toPublicBookingPreview(booking) };
    } catch {
        link.value = null;
        errorMessage.value = t('publicCustomerLink.loadFailed');
    } finally {
        isLoading.value = false;
    }
}

async function onUse(): Promise<void> {
    errorMessage.value = '';
    isSubmitting.value = true;

    try {
        setFromPayload(await postPublicJson(consumeLink.url(), { token: token.value }));
        isDone.value = true;
    } catch (error) {
        if (error instanceof PublicApiRequestError && error.status === 422) {
            // The delay passed while the page was open: read the reason again.
            await load();
        } else {
            errorMessage.value = t('publicCustomerLink.useFailed');
        }
    } finally {
        isSubmitting.value = false;
    }
}

watch(token, () => void load(), { immediate: true });
</script>
