import { readonly, ref } from 'vue';
import { destroy, show } from '../actions/App/Http/Controllers/Api/CustomerSessionController';
import { requestJson } from '../services/http.client';
import { fetchPublicJson } from '../services/publicApi';

export type SignedInCustomer = { name: string; email: string };

/** Who is signed in on the public site. Unrelated to the staff session. */
const customer = ref<SignedInCustomer | null>(null);

export function useCustomerSession() {
    function setFromPayload(payload: unknown): void {
        customer.value = (payload as { customer?: SignedInCustomer | null }).customer ?? null;
    }

    async function load(): Promise<void> {
        try {
            setFromPayload(await fetchPublicJson(show.url()));
        } catch {
            customer.value = null;
        }
    }

    async function signOut(): Promise<void> {
        await requestJson(destroy.url(), { method: 'DELETE', withCsrf: true });
        customer.value = null;
    }

    return { customer: readonly(customer), setFromPayload, load, signOut };
}
