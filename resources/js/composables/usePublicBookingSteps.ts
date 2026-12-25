import { computed } from 'vue';
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router';

/** The steps of a public booking in the address and the history of the browser: one entry for each step. */
export function usePublicBookingSteps() {
    const route = useRoute();
    const router = useRouter();
    let isGoingBack = false;

    const queryText = (name: string): string => {
        const value = route.query[name];
        return typeof value === 'string' ? value.trim() : '';
    };

    const requestedTripId = computed((): string => queryText('trip'));
    const requestedBookingId = computed((): string => queryText('booking'));
    /** What the address asks for. The page may not be able to show it. */
    const requestedStep = computed((): number => {
        if (requestedTripId.value === '') {
            return 1;
        }
        return queryText('step') === '3' ? 3 : 2;
    });

    /** How many entries just before this one hold the steps before it: none after a direct link. */
    const stepsBehind = (): number => Number(router.options.history.state.stepsBehind ?? 0);

    /** Keeps the parameters of others, such as those of a campaign. */
    function queryWith(own: LocationQueryRaw): LocationQueryRaw {
        const { step: _step, trip: _trip, booking: _booking, ...others } = route.query;
        return { ...others, ...own };
    }

    const stepQuery = (step: number, tripId: string): LocationQueryRaw =>
        queryWith(step === 1 ? {} : { step: String(step), trip: tripId });

    async function goToNextStep(step: number, tripId: string): Promise<void> {
        await router.push({ query: stepQuery(step, tripId), state: { stepsBehind: stepsBehind() + 1 } });
    }

    /** Goes back in the history while the step is there, as the browser would, and never out of the page. */
    async function goBackToStep(step: number): Promise<void> {
        if (isGoingBack) {
            return;
        }
        const tripId = requestedTripId.value;
        const distance = requestedStep.value - step;
        const entriesBack = Math.min(distance, stepsBehind());
        if (entriesBack > 0) {
            isGoingBack = true;
            await new Promise<void>((resolve) => {
                const stopListening = router.afterEach(() => {
                    stopListening();
                    resolve();
                });
                router.go(-entriesBack);
            });
            isGoingBack = false;
        }
        if (entriesBack < distance) {
            await router.replace({ query: stepQuery(step, tripId), state: { stepsBehind: 0 } });
        }
    }

    /** Takes the place of the contact step, so that Back does not lead to the same booking again. */
    async function showBooking(bookingId: string): Promise<void> {
        const location = { query: queryWith({ booking: bookingId }), state: { stepsBehind: 0 } };
        await (requestedStep.value === 3 ? router.replace(location) : router.push(location));
    }

    /** For a booking that cannot be shown. */
    async function leaveBooking(): Promise<void> {
        await router.replace({ query: queryWith({}), state: { stepsBehind: 0 } });
    }

    async function startAnotherBooking(): Promise<void> {
        await router.push({ query: queryWith({}) });
    }

    return {
        requestedTripId,
        requestedBookingId,
        requestedStep,
        goToNextStep,
        goBackToStep,
        showBooking,
        leaveBooking,
        startAnotherBooking,
    };
}
