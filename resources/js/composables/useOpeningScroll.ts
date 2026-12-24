import { onMounted, onUnmounted, watch, type Ref } from 'vue';

/**
 * Scrolls to a target (a trip, an hour) once each time a period opens, as soon as its trips are known. A
 * sync never scrolls after that. Someone who already scrolls, clicks, types or has the focus on a trip is
 * left alone.
 *
 * @param openedPeriod Changes when another period opens.
 * @param target What to show, or `null` while the trips are unknown or when there is nothing to show.
 */
export function useOpeningScroll(
    openedPeriod: Readonly<Ref<string>>,
    target: Readonly<Ref<string | null>>,
    scrollTo: (target: string) => void,
): void {
    let scrolledPeriod: string | null = null;
    let isWaiting = false;

    function update(): void {
        if (scrolledPeriod !== openedPeriod.value) {
            scrolledPeriod = openedPeriod.value;
            isWaiting = true;
        }
        if (isWaiting && target.value !== null) {
            isWaiting = false;
            scrollTo(target.value);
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

    watch([openedPeriod, target], update, { flush: 'post' });
}
