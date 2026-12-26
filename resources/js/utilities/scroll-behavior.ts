/** Smooth, unless the person asked their device for less motion. */
export function preferredScrollBehavior(): ScrollBehavior {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
}
