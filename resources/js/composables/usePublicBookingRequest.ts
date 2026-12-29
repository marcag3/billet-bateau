import { ref } from 'vue';
import { show } from '../actions/App/Http/Controllers/Api/PublicBookingHoldController';
import type { CreatedBookingPayload } from '../models/public-booking/public-booking.types';
import { postPublicJson } from '../services/publicApi';
import { cleanText } from '../utilities/clean-text';
import { drawGuestToken } from '../utilities/guest-token';
import type { SentBookingRequest } from '../utilities/public-booking-storage';

type Guest = Omit<SentBookingRequest, 'token'>;

/** Only for the answer that says whether an earlier request booked: the page goes on without it. */
export const RECOVERY_LIMIT_MS = 5000;

const isSameText = (one: string, other: string): boolean =>
    cleanText(one).toLowerCase() === cleanText(other).toLowerCase();

/**
 * The request to book that no booking answered to yet: the server may have accepted it, although its answer was lost.
 * Every other try of the same guest sends its secret again, and gets that booking instead of a second one.
 */
export function usePublicBookingRequest() {
    const sent = ref<SentBookingRequest | null>(null);

    /**
     * Whether the request is theirs: one who corrects their name or their address keeps the other, and the next guest of
     * the device has neither. After a customer signed out, the name is not enough.
     */
    function isFrom({ name, email, account }: Guest): boolean {
        if (sent.value === null) {
            return false;
        }
        const hasSignedOut = typeof sent.value.account === 'string' && sent.value.account !== account;
        return isSameText(email, sent.value.email) || (!hasSignedOut && isSameText(name, sent.value.name));
    }

    /** Call it before the request leaves. */
    function start(guest: Guest): string {
        const token = isFrom(guest) ? sent.value!.token : drawGuestToken();
        sent.value = { token, ...guest };
        return token;
    }

    /** Null when the request made no booking, or without an answer. */
    async function findBooking(): Promise<CreatedBookingPayload | null> {
        const token = sent.value?.token;
        if (token === undefined) {
            return null;
        }
        try {
            const signal = AbortSignal.timeout(RECOVERY_LIMIT_MS);
            const { data } = (await postPublicJson(show.url(), { token }, { signal })) as { data: CreatedBookingPayload };
            return sent.value?.token === token ? data : null;
        } catch {
            return null;
        }
    }

    return { sent, isFrom, start, findBooking };
}
