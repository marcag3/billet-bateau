import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue';
import { correctEmail, resend, show } from '../actions/App/Http/Controllers/Api/PublicBookingHoldController';
import type { CreatedBookingPayload } from '../models/public-booking/public-booking.types';
import { postPublicJson } from '../services/publicApi';

/**
 * Follows a booking from the device that made it: the guest confirms it elsewhere, staff may cancel it, and
 * its seats are released after a while.
 */
export function usePublicBookingHold(
    booking: Readonly<Ref<CreatedBookingPayload>>,
    onChange: (booking: CreatedBookingPayload) => void,
) {
    const token = computed(() => booking.value.guest_token ?? '');
    const pendingRequest = ref<'resend' | 'correct' | null>(null);
    /** Counts the changes sent, to ignore a state that was read before one of them. */
    let changeCount = 0;
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;

    async function request(url: string, body: Record<string, unknown> = {}): Promise<CreatedBookingPayload> {
        const { data } = (await postPublicJson(url, { token: token.value, ...body })) as { data: CreatedBookingPayload };
        return { ...data, guest_token: token.value };
    }

    /** Without an answer, what the page shows stays. */
    async function refresh(): Promise<void> {
        if (token.value === '' || pendingRequest.value !== null) {
            return;
        }
        const countBefore = changeCount;
        try {
            const current = await request(show.url());
            if (changeCount === countBefore) {
                onChange(current);
            }
        } catch {
            // Tried again when the guest comes back to the page.
        }
    }

    async function change(name: 'resend' | 'correct', send: () => Promise<CreatedBookingPayload>): Promise<void> {
        pendingRequest.value = name;
        changeCount += 1;
        try {
            onChange(await send());
        } finally {
            pendingRequest.value = null;
        }
    }

    const resendEmail = (): Promise<void> => change('resend', () => request(resend.url()));
    const correctAddress = (email: string): Promise<void> =>
        change('correct', () => request(correctEmail.url(), { contact_email: email }));

    function onVisibilityChange(): void {
        if (document.visibilityState === 'visible') {
            void refresh();
        }
    }

    watch(
        () => booking.value.confirmation_expires_at,
        (expiresAt) => {
            clearTimeout(deadlineTimer);
            const delay = expiresAt == null ? 0 : Date.parse(expiresAt) - Date.now();
            if (delay > 0) {
                // One second later: the server must see it as passed too.
                deadlineTimer = setTimeout(() => void refresh(), delay + 1000);
            }
        },
        { immediate: true },
    );

    onMounted(() => {
        void refresh();
        document.addEventListener('visibilitychange', onVisibilityChange);
        window.addEventListener('online', onVisibilityChange);
    });

    onBeforeUnmount(() => {
        clearTimeout(deadlineTimer);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('online', onVisibilityChange);
    });

    return { canChange: computed(() => token.value !== ''), pendingRequest, refresh, resendEmail, correctAddress };
}
