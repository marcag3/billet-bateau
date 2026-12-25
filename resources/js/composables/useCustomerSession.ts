import { readonly, ref } from 'vue';
import { destroy, show } from '../actions/App/Http/Controllers/Api/CustomerSessionController';
import { requestJson } from '../services/http.client';
import { fetchPublicJson } from '../services/publicApi';

export type SignedInCustomer = { name: string; email: string };

/** Who is signed in on the public site. Unrelated to the staff session. */
const customer = ref<SignedInCustomer | null>(null);
/** Without an answer from the server, no customer does not mean signed out. */
const isKnown = ref(false);

export function useCustomerSession() {
    function setFromPayload(payload: unknown): void {
        customer.value = (payload as { customer?: SignedInCustomer | null }).customer ?? null;
        isKnown.value = true;
    }

    async function load(): Promise<void> {
        try {
            setFromPayload(await fetchPublicJson(show.url()));
        } catch {
            customer.value = null;
            isKnown.value = false;
        }
    }

    async function signOut(): Promise<void> {
        await requestJson(destroy.url(), { method: 'DELETE', withCsrf: true });
        customer.value = null;
    }

    return { customer: readonly(customer), isKnown: readonly(isKnown), setFromPayload, load, signOut };
}
