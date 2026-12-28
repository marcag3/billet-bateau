<template>
    <q-page class="max-w-[560px] mx-auto p-4 column gap-4">
        <div>
            <h1 ref="titleRef" tabindex="-1" class="text-h5 text-weight-bold mb-0 outline-none!">{{ t('publicCustomerBookings.title') }}</h1>
            <div role="status">
                <AppAlertBanner v-if="hasHoldExpired" variant="info" class="mt-4 mb-0!">
                    {{ t('publicBooking.expiredBody') }}
                </AppAlertBanner>
            </div>
        </div>

        <div v-if="isLoading" class="row justify-center p-8">
            <q-spinner color="primary" size="48px" />
        </div>

        <AppAlertBanner v-else-if="loadError !== ''" variant="error">
            {{ loadError }}
            <template #action>
                <q-btn flat no-caps :label="t('publicCustomerBookings.retry')" @click="retry" />
            </template>
        </AppAlertBanner>

        <template v-else>
            <template v-if="onHold.length > 0">
                <h2 class="text-subtitle1 text-weight-medium mb-0">{{ t('publicCustomerBookings.toConfirm') }}</h2>
                <PublicCustomerHoldCard v-for="booking in onHold" :key="booking.summary.id" :booking="booking"
                    :is-saving="isSaving" :is-confirming="confirmingId === booking.summary.id"
                    @confirm="onConfirm(booking)" @cancel="onCancel(booking)" />
            </template>

            <h2 v-if="upcoming.length > 0 || onHold.length === 0" class="text-subtitle1 text-weight-medium mb-0">
                {{ t('publicCustomerBookings.upcoming') }}
            </h2>
            <PublicCustomerBookingCard v-for="booking in upcoming" :key="booking.summary.id" :booking="booking"
                @change-trip="openTrips(booking)" @reduce="openDialog('seats', booking)" @cancel="onCancel(booking)" />
            <div v-if="upcoming.length === 0 && onHold.length === 0" class="column items-start gap-2">
                <p class="mb-0!">{{ t('publicCustomerBookings.noUpcoming') }}</p>
                <q-btn color="primary" no-caps :label="t('publicCustomerBookings.seePrograms')"
                    :to="{ name: 'public.home' }" />
            </div>

            <template v-if="history.length > 0">
                <h2 class="text-subtitle1 text-weight-medium mb-0">{{ t('publicCustomerBookings.history') }}</h2>
                <q-list bordered separator class="bg-white rounded-borders wrap-anywhere" data-testid="history">
                    <q-item v-for="booking in history" :key="booking.summary.id">
                        <q-item-section>
                            <q-item-label>{{ booking.summary.productName || booking.summary.programName }}</q-item-label>
                            <q-item-label class="whitespace-pre-line">{{ departureLabel(booking) }}</q-item-label>
                            <q-item-label caption>{{ booking.summary.ticketSummary }}</q-item-label>
                            <q-item-label v-if="booking.total !== null" caption>
                                {{ t('publicCustomerBookings.total', { total: formatBookingTotal(booking.total, String(locale), t) }) }}
                            </q-item-label>
                        </q-item-section>
                        <q-item-section v-if="booking.status === 'cancelled'" side>
                            <q-badge color="grey-7" :label="t('publicCustomerBookings.cancelled')" />
                        </q-item-section>
                    </q-item>
                </q-list>
            </template>
        </template>

        <template v-if="selected !== null">
            <PublicCustomerBookingSeatsDialog v-if="dialogKind === 'seats'" :key="dialogKey" v-model="isDialogOpen"
                :booking="selected" :is-saving="isSaving" @confirm="onReduce" @hide="restoreFocusAfterDialog" />
            <PublicCustomerBookingTripDialog v-if="dialogKind === 'trip'" :key="dialogKey" v-model="isDialogOpen"
                :booking="selected" :trips="trips" :is-saving="isSaving" :error-message="dialogError"
                @confirm="onChangeTrip" @hide="restoreFocusAfterDialog" />
        </template>
    </q-page>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import { useQuasar } from 'quasar';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import PublicCustomerBookingCard from '../components/public-customer/PublicCustomerBookingCard.vue';
import PublicCustomerBookingSeatsDialog from '../components/public-customer/PublicCustomerBookingSeatsDialog.vue';
import PublicCustomerBookingTripDialog from '../components/public-customer/PublicCustomerBookingTripDialog.vue';
import PublicCustomerHoldCard from '../components/public-customer/PublicCustomerHoldCard.vue';
import AppAlertBanner from '../components/ui/AppAlertBanner.vue';
import { useConfirmDialog } from '../composables/useConfirmDialog';
import { useCustomerBookings, type CustomerBooking } from '../composables/useCustomerBookings';
import { useCustomerSession } from '../composables/useCustomerSession';
import { useHoldRefresh } from '../composables/useHoldRefresh';
import { useNotifyAsyncAction } from '../composables/useNotifyAsyncAction';
import { usePublicPageTitle } from '../composables/usePublicPageTitle';
import { useSentence } from '../composables/useSentence';
import type { BookingTripOption } from '../models/public-booking/public-booking.types';
import { JsonRequestError, requestErrorStatus } from '../services/http.client';
import { describeError } from '../utilities/describe-error';
import { formatDepartureLabel } from '../utilities/program-timezone-datetime';
import { formatBookingTotal } from '../utilities/ticket-type-display';

/** At most 30 reads a minute for someone who keeps switching tabs: the server allows 120 for one Internet address. */
const MIN_REFRESH_GAP_MS = 2000;
/** The page and the network often come back together: one read is enough. */
const SAME_RETURN_MS = 100;

const { t, locale } = useI18n();
const $q = useQuasar();
const { notifyDone } = useNotifyAsyncAction();
const router = useRouter();
const { confirm: askToConfirm } = useConfirmDialog();
const { customer, setFromPayload } = useCustomerSession();
const { bookings, load, loadTrips, changeTrip, reduce, confirm, cancel } = useCustomerBookings();
usePublicPageTitle(() => t('publicCustomerBookings.title'));

const isLoading = ref(true);
const loadError = useSentence();
const isSaving = ref(false);
const confirmingId = ref('');
/** The time to confirm a booking passed while the page was open. */
const hasHoldExpired = ref(false);
const titleRef = useTemplateRef<HTMLElement>('titleRef');

/** The dialog stays in the page once closed: Quasar gives the focus back while it hides. */
const isDialogOpen = ref(false);
const dialogKind = ref<'seats' | 'trip'>('seats');
/** A new one each time, so that a dialog starts from the booking and not from what was typed before. */
const dialogKey = ref(0);
let dialogOpener: FocusedPlace | null = null;
/** As it was when its dialog opened: the list may change behind it, and the server refuses what is no longer possible. */
const selected = ref<CustomerBooking | null>(null);
const selectedId = computed(() => selected.value?.summary.id ?? '');
const trips = ref<BookingTripOption[] | null>(null);
const dialogError = useSentence();

/** The one that runs out first on top. */
const onHold = computed(() =>
    bookings.value
        .filter((booking) => booking.status === 'pending')
        .sort((a, b) => holdEnd(a) - holdEnd(b)),
);
const upcoming = computed(() => bookings.value.filter((booking) => booking.status === 'upcoming'));
/** Latest departure first. */
const history = computed(() =>
    bookings.value.filter((booking) => booking.status === 'past' || booking.status === 'cancelled').reverse(),
);

function holdEnd(booking: CustomerBooking): number {
    return Date.parse(booking.confirmationExpiresAt ?? '');
}

function departureLabel(booking: CustomerBooking): string {
    const { departureAt, timezone } = booking.summary;
    return departureAt === '' ? '—' : formatDepartureLabel(departureAt, timezone, String(locale.value));
}

/** Whether the session ended, in which case the customer signs in again. */
function leaveIfSignedOut(error: unknown): boolean {
    if (requestErrorStatus(error) !== 401) {
        return false;
    }

    // Nothing can be saved any more: the dialog would ask about its changes instead of leaving.
    isDialogOpen.value = false;
    setFromPayload({ customer: null });
    void router.replace({ name: 'public.customer.login' });
    return true;
}

async function refresh(): Promise<void> {
    loadError.value = '';

    try {
        await load();
    } catch (error) {
        if (!leaveIfSignedOut(error)) {
            loadError.value = () => describeError(error, t('publicCustomerBookings.loadFailed'));
        }
    } finally {
        isLoading.value = false;
    }
}

function retry(): Promise<void> {
    isLoading.value = true;
    return refresh();
}

let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let refreshedAt = -Infinity;

/** A read always follows the last call, even when it has to wait. */
function requestRefresh(): void {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(
        () => void refreshQuietly(),
        Math.max(SAME_RETURN_MS, refreshedAt + MIN_REFRESH_GAP_MS - performance.now()),
    );
}
useHoldRefresh(() => onHold.value[0]?.confirmationExpiresAt, requestRefresh);
onBeforeUnmount(() => clearTimeout(refreshTimer));

/** Without an answer, what the page shows stays. */
async function refreshQuietly(): Promise<void> {
    if (isSaving.value) {
        // The change reads the bookings itself, once it is done.
        return;
    }

    refreshedAt = performance.now();
    if (isLoading.value) {
        requestRefresh();
        return;
    }

    const before = onHold.value;

    try {
        await load();
    } catch (error) {
        leaveIfSignedOut(error);
        return;
    }

    loadError.value = '';
    hasHoldExpired.value ||= before.some((booking) => holdEnd(booking) <= Date.now() && find(booking) === undefined);
}

type FocusedPlace = { element: HTMLElement; card: Element | null; isByKeyboard: boolean };

/** Null when nothing has the focus, as after a tap in Safari. */
function focusedPlace(): FocusedPlace | null {
    const element = document.activeElement;

    return element instanceof HTMLElement && element !== document.body
        ? { element, card: element.closest('.q-card'), isByKeyboard: element.matches(':focus-visible') }
        : null;
}

/** When the browser dropped the focus: back to what had it, else to the same card, else to the title. */
function restoreFocus({ element, card }: FocusedPlace, focusOtherwise = focusTitle): void {
    if (document.activeElement !== document.body) {
        return;
    }

    const target = element.isConnected ? element : card?.isConnected ? card.querySelector('button') : null;
    if (target === null) {
        focusOtherwise();
    } else {
        target.focus({ preventScroll: true });
    }
}

// What had the focus may move in the page, or leave it.
watch([bookings, isLoading, loadError], async () => {
    const place = focusedPlace();
    await nextTick();
    if (place !== null) {
        restoreFocus(place);
    }
});

/** Quasar gives the focus back to the button that opened the dialog, unless it is gone. */
async function restoreFocusAfterDialog(): Promise<void> {
    const opener = dialogOpener;
    await nextTick();
    if (opener !== null) {
        // Someone who taps or clicks keeps the view where it is.
        restoreFocus(opener, opener.isByKeyboard ? focusTitle : () => titleRef.value?.focus({ preventScroll: true }));
    }
}

function find(booking: CustomerBooking): CustomerBooking | undefined {
    return bookings.value.find(({ summary }) => summary.id === booking.summary.id);
}

function focusTitle(): void {
    titleRef.value?.focus({ preventScroll: true });
    titleRef.value?.scrollIntoView?.({ block: 'nearest' });
}

/** The card, which had the focus, is gone. */
async function focusTitleIfMoved(booking: CustomerBooking): Promise<void> {
    await nextTick();
    if (find(booking)?.status !== booking.status) {
        focusTitle();
    }
}

/** Runs a change, then shows the bookings as the server has them now, whether it was accepted or not. */
async function save(
    change: () => Promise<void>,
    successMessage: string,
    refusalMessage: (error: unknown) => string = defaultRefusalMessage,
): Promise<void> {
    if (isSaving.value) {
        return;
    }

    isSaving.value = true;
    hasHoldExpired.value = false;
    dialogError.value = '';

    try {
        await change();
        isDialogOpen.value = false;
        notifyDone(successMessage);
        await refresh();
    } catch (error) {
        if (!leaveIfSignedOut(error)) {
            await refresh();
            await showRefusal(error, refusalMessage);
        }
    } finally {
        isSaving.value = false;
    }
}

function defaultRefusalMessage(): string {
    return t('publicCustomerBookings.changeRefused');
}

/** The server knows why, unless the booking is gone: the time has passed, or the trip was cancelled. */
function holdRefusalMessage(error: unknown): string {
    const holdGone = t('publicCustomerBookings.holdGone');
    return requestErrorStatus(error) === 422 ? describeError(error, holdGone) : holdGone;
}

async function showRefusal(error: unknown, refusalMessage: (error: unknown) => string): Promise<void> {
    if (error instanceof JsonRequestError && error.fieldErrors.trip_id !== undefined) {
        dialogError.value = () => t('publicCustomerBookings.tripRefused');
        selected.value = bookings.value.find(({ summary }) => summary.id === selectedId.value) ?? selected.value;
        await refreshTrips();
        return;
    }

    const status = requestErrorStatus(error);
    isDialogOpen.value = false;
    $q.notify({
        type: 'negative',
        message:
            status === 422 || status === 404
                ? refusalMessage(error)
                : describeError(error, t('publicCustomerBookings.changeFailed')),
    });
}

function openDialog(kind: 'seats' | 'trip', booking: CustomerBooking): void {
    dialogOpener = focusedPlace();
    selected.value = booking;
    dialogError.value = '';
    dialogKind.value = kind;
    dialogKey.value += 1;
    isDialogOpen.value = true;
}

async function openTrips(booking: CustomerBooking): Promise<void> {
    openDialog('trip', booking);
    await refreshTrips();
}

async function refreshTrips(): Promise<void> {
    trips.value = null;

    try {
        trips.value = await loadTrips(selectedId.value);
    } catch (error) {
        if (!leaveIfSignedOut(error) && dialogError.value === '') {
            dialogError.value = () => describeError(error, t('publicCustomerBookings.tripsFailed'));
        }
    }
}

function onReduce(quantitiesToKeep: Record<string, number>): Promise<void> {
    return save(() => reduce(selectedId.value, quantitiesToKeep), t('publicCustomerBookings.seatsReduced'));
}

function onChangeTrip(tripId: string): Promise<void> {
    return save(() => changeTrip(selectedId.value, tripId), t('publicCustomerBookings.tripChanged'));
}

async function onConfirm(booking: CustomerBooking): Promise<void> {
    if (isSaving.value) {
        return;
    }

    confirmingId.value = booking.summary.id;
    await save(() => confirm(booking.summary.id), t('publicCustomerBookings.holdConfirmed'), holdRefusalMessage);
    confirmingId.value = '';
    await focusTitleIfMoved(booking);
}

function onCancel(booking: CustomerBooking): void {
    const isOnHold = booking.status === 'pending';
    const departure = departureLabel(booking).replace('\n', ', ');

    askToConfirm({
        title: t('publicCustomerBookings.cancel'),
        message: t(isOnHold ? 'publicCustomerBookings.cancelHoldConfirm' : 'publicCustomerBookings.cancelConfirm', {
            departure,
        }),
        okLabel: t('publicCustomerBookings.cancel'),
        cancelLabel: t('publicBookingCancel.keepBooking'),
        isDestructive: true,
        onOk: async () => {
            await save(
                () => cancel(booking.summary.id),
                t('publicCustomerBookings.cancelDone'),
                isOnHold ? holdRefusalMessage : undefined,
            );
            await focusTitleIfMoved(booking);
        },
        onCancel: () => void focusTitleIfMoved(booking),
    });
}

onMounted(() => void refresh());

// Signed out from the menu: the bookings leave the screen too.
watch(customer, (current) => {
    if (current === null) {
        void router.replace({ name: 'public.customer.login' });
    }
});
</script>
