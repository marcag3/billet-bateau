import { onMounted, onUnmounted, watch, type Ref } from 'vue';

/**
 * Scrolls to a trip once each time a day opens, as soon as its trips are known. A sync never scrolls
 * after that. Someone who already scrolls, clicks, types or has the focus on a trip is left alone.
 *
 * @param openedDay Changes when another day opens.
 * @param targetTripId The trip to show, or `null` while the trips are unknown or when there is none.
 */
export function useOpeningScroll(
    openedDay: Readonly<Ref<string>>,
    targetTripId: Readonly<Ref<string | null>>,
    scrollToTrip: (tripId: string) => void,
): void {
    let scrolledDay: string | null = null;
    let isWaiting = false;

    function update(): void {
        if (scrolledDay !== openedDay.value) {
            scrolledDay = openedDay.value;
            isWaiting = true;
        }
        if (isWaiting && targetTripId.value !== null) {
            isWaiting = false;
            scrollToTrip(targetTripId.value);
        }
    }

    function stopWaiting(): void {
        isWaiting = false;
    }

    function onFocusIn(event: FocusEvent): void {
        if (event.target instanceof Element && event.target.closest('section') !== null) {
            stopWaiting();
        }
    }

    const interactions = ['pointerdown', 'wheel', 'keydown'] as const;

    onMounted(() => {
        update();
        interactions.forEach((type) =>
            window.addEventListener(type, stopWaiting, { capture: true, passive: true }),
        );
        window.addEventListener('focusin', onFocusIn);
    });
    onUnmounted(() => {
        interactions.forEach((type) =>
            window.removeEventListener(type, stopWaiting, { capture: true }),
        );
        window.removeEventListener('focusin', onFocusIn);
    });

    watch([openedDay, targetTripId], update, { flush: 'post' });
}
