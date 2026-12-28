import { debounce } from 'quasar';
import { onUnmounted, ref, watch, type WatchSource } from 'vue';
import { hasLostFocus } from '../utilities/focus-keeper';
import { controlPanelTripSectionId } from '../utilities/control-panel-trip-card-layout';
import { preferredScrollBehavior } from '../utilities/scroll-behavior';
import { useHorizontalScrollAnchor } from './useHorizontalScrollAnchor';

/** A card cut by the edge of the screen counts as visible from this part of its width. */
const VISIBLE_PART = 0.6;

/**
 * Position of the lane of trip cards: which trips it shows, and how to go to one. The cards in view stay
 * in place when others are added or removed.
 *
 * @param lane Element that scrolls sideways and holds the section of each trip.
 * @param changes What adds or removes trips.
 */
export function useControlPanelTripLane(lane: () => HTMLElement | null, changes: WatchSource) {
    /** Section ids of the trips on the screen, from left to right. */
    const visibleSectionIds = ref<string[]>([]);

    function measure(): void {
        const element = lane();
        if (element === null) {
            visibleSectionIds.value = [];
            return;
        }
        const view = element.getBoundingClientRect();
        visibleSectionIds.value = [...element.querySelectorAll('section')]
            .filter((section) => {
                const { left, right, width } = section.getBoundingClientRect();
                const visibleWidth = Math.min(right, view.right) - Math.max(left, view.left);
                return width > 0 && visibleWidth >= width * VISIBLE_PART;
            })
            .map((section) => section.id);
    }

    /** Waits for the end of a scroll: the cards that only pass by do not count. */
    const measureAfterScroll = debounce(measure, 100);
    onUnmounted(() => measureAfterScroll.cancel());

    // Once the cards are back in place.
    useHorizontalScrollAnchor(lane, 'section', changes);
    watch(changes, measure, { flush: 'post' });

    function sectionOf(tripId: string): HTMLElement | null {
        return document.getElementById(controlPanelTripSectionId(tripId));
    }

    function scrollToTrip(tripId: string, behavior: ScrollBehavior): void {
        const element = lane();
        const section = sectionOf(tripId);
        if (element === null || section === null) {
            return;
        }
        const offset = section.getBoundingClientRect().left - element.getBoundingClientRect().left;
        element.scrollTo({ left: element.scrollLeft + offset, behavior });
    }

    /** For the opening of a day: at once, and without taking the focus from elsewhere. */
    function openOnTrip(tripId: string): void {
        // What had the focus left with the day before. The first card, which would get it, may be off the screen.
        if (hasLostFocus()) {
            focusTitle(tripId);
        }
        scrollToTrip(tripId, 'instant');
        measure();
    }

    /** For someone who asks for this trip: shows its card from the top, with the focus on its title. */
    function goToTrip(tripId: string): void {
        const element = lane();
        const title = focusTitle(tripId);
        if (element === null || title === null) {
            return;
        }
        const behavior = preferredScrollBehavior();
        scrollToTrip(tripId, behavior);

        const { top, bottom } = title.getBoundingClientRect();
        const hiddenAtTop = parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
        if (top < hiddenAtTop || bottom > window.innerHeight) {
            element.scrollIntoView({ block: 'start', behavior });
        }
    }

    function focusTitle(tripId: string): HTMLElement | null {
        const title = sectionOf(tripId)?.querySelector('h2') ?? null;
        title?.focus({ preventScroll: true });
        return title;
    }

    return {
        visibleSectionIds,
        measure,
        measureAfterScroll,
        scrollToTrip,
        openOnTrip,
        goToTrip,
    };
}
