import { readonly, ref, watch } from 'vue';
import { destroy, show } from '../actions/App/Http/Controllers/Api/CustomerSessionController';
import { fetchPublicJson, sendPublicJson } from '../services/publicApi';
import { recordSessionChange } from '../store/auth-marker';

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

    /** Resolves without knowing after the limit. */
    async function waitUntilKnown(limitMs: number): Promise<void> {
        if (isKnown.value) {
            return;
        }
        await new Promise<void>((resolve) => {
            const stop = watch(isKnown, () => finish());
            const timer = setTimeout(finish, limitMs);
            function finish(): void {
                stop();
                clearTimeout(timer);
                resolve();
            }
        });
    }

    async function signOut(): Promise<void> {
        await sendPublicJson('DELETE', destroy.url());
        recordSessionChange();
        customer.value = null;
    }

    return { customer: readonly(customer), isKnown: readonly(isKnown), setFromPayload, load, waitUntilKnown, signOut };
}
