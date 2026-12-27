import { computed, ref } from 'vue';
import { show } from '../actions/App/Http/Controllers/Api/CustomerPrefillController';
import { fetchPublicJson } from '../services/publicApi';
import { useCustomerSession } from './useCustomerSession';

/** What the signed-in customer gave with their earlier bookings. */
type CustomerPrefill = {
    email: string;
    phone: string | null;
    country: string | null;
    /** By question of the program. */
    answers: Record<string, string>;
};

export function useCustomerPrefill(identifier: () => string) {
    const { customer } = useCustomerSession();
    const received = ref<CustomerPrefill | null>(null);
    /** Null too when the server answered for another account, as when someone else signed in from another tab. */
    const prefill = computed(() => (received.value?.email === customer.value?.email ? received.value : null));
    let forgottenCount = 0;

    async function loadPrefill(): Promise<void> {
        const countBefore = forgottenCount;
        try {
            const { data } = (await fetchPublicJson(show.url(identifier()))) as { data?: CustomerPrefill };
            if (countBefore === forgottenCount) {
                received.value = data ?? null;
            }
        } catch {
            // The guest fills the form, as without an account.
        }
    }

    /** Ignores an answer still on its way too. */
    function forgetPrefill(): void {
        forgottenCount += 1;
        received.value = null;
    }

    return { prefill, loadPrefill, forgetPrefill };
}
