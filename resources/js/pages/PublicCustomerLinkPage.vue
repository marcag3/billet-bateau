<template>
    <q-page class="max-w-[560px] mx-auto p-4">
        <div v-if="isLoading && !isLoadFailed && !isSubmitting" class="row justify-center p-8">
            <q-spinner color="primary" size="48px" />
        </div>

        <q-card v-else-if="link !== null" flat bordered class="bg-white">
            <q-card-section class="row items-center gap-3 pb-2!">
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
                <p class="text-body1 mb-0! wrap-anywhere">
                    {{ t(isDone ? 'publicCustomerLink.signedInAs' : 'publicCustomerLink.willSignIn', { email: link.email }) }}
                </p>
                <AppArrivalNotice v-if="isDone && link.booking !== null" :departure-at="link.booking.departureAt"
                    :timezone="link.booking.timezone" />
                <q-btn v-if="!isDone" color="positive" no-caps class="full-width" data-testid="use-link"
                    :label="t(link.booking !== null ? 'publicCustomerLink.confirmButton' : 'publicCustomerLink.signInButton')"
                    :loading="isSubmitting" @click="onUse"
                    @vue:before-unmount="({ el }) => moveFocusToPageTitle(el as HTMLElement)" />
                <q-btn v-else color="primary" no-caps class="full-width"
                    :label="t('publicCustomerLink.seeBookings')" :to="{ name: 'public.customer.bookings' }" />
            </q-card-section>
        </q-card>

        <PublicErrorCard v-else :message="errorMessage" :can-retry="isLoadFailed" :is-retrying="isLoading"
            :show-bookings="!offersNewLink"
            :icon="reason === 'already_confirmed' ? 'check_circle' : undefined"
            :icon-color="reason === 'already_confirmed' ? 'positive' : undefined" @retry="load">
            <template v-if="offersNewLink" #default>
                <q-btn color="primary" no-caps class="min-h-11!" :label="t('publicCustomerLink.askNewLink')"
                    :to="{ name: 'public.customer.login' }" />
            </template>
        </PublicErrorCard>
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
import PublicErrorCard from '../components/molecules/PublicErrorCard.vue';
import AppAlertBanner from '../components/ui/AppAlertBanner.vue';
import { useCustomerSession } from '../composables/useCustomerSession';
import { toPublicBookingPreview, type PublicBookingPreview } from '../composables/usePublicBookingPreview';
import { usePublicPageTitle } from '../composables/usePublicPageTitle';
import { useSentence } from '../composables/useSentence';
import { requestErrorStatus } from '../services/http.client';
import { postPublicJson } from '../services/publicApi';
import { describeError } from '../utilities/describe-error';
import { moveFocusToPageTitle } from '../utilities/focus-after-removal';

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
/** Until the next answer: the card stays while the customer tries again. */
const isLoadFailed = ref(false);
const link = ref<LinkPreview | null>(null);
const reason = ref('');
const errorMessage = useSentence();

/** After the `#`, which the browser never sends to the server. */
const token = computed(() => route.hash.replace(/^#/, ''));

const title = computed(() => {
    if (link.value?.booking == null) {
        return t(isDone.value ? 'publicCustomerLink.signedInTitle' : 'publicCustomerLink.signInTitle');
    }
    return t(isDone.value ? 'publicCustomerLink.confirmedTitle' : 'publicCustomerLink.confirmTitle');
});
usePublicPageTitle(() => (link.value === null ? undefined : title.value));

const offersNewLink = computed(() => reason.value === 'expired' || reason.value === 'used');

function refuse(refusal: string): void {
    link.value = null;
    isLoadFailed.value = false;
    reason.value = refusal;
    errorMessage.value = () => t(REASON_KEYS[refusal] ?? 'publicCustomerLink.invalidLink');
}

/** Too many requests say nothing about the link: it works again a minute later. */
function failureMessage(error: unknown, otherwise: string): string {
    return requestErrorStatus(error) === 429 ? t('publicCustomerLink.tooMany') : describeError(error, otherwise);
}

async function load(): Promise<void> {
    isLoading.value = true;
    isDone.value = false;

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
        isLoadFailed.value = false;
        reason.value = '';
        errorMessage.value = '';
    } catch (error) {
        link.value = null;
        isLoadFailed.value = true;
        reason.value = '';
        errorMessage.value = () => failureMessage(error, t('publicCustomerLink.loadFailed'));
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
        if (requestErrorStatus(error) === 422) {
            // The delay passed while the page was open: read the reason again. The card, with its button, stays meanwhile.
            await load();
        } else {
            errorMessage.value = () => failureMessage(error, t('publicCustomerLink.useFailed'));
        }
    } finally {
        isSubmitting.value = false;
    }
}

watch(token, () => void load(), { immediate: true });
</script>
