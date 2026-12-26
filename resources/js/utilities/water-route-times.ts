/** Same rule as `WaterRoutePreparation` on the server. */
const DEFAULT_PREPARATION_MINUTES = 15;

/** The preparation is part of the total, so a route that is too short for the default has none. */
export function defaultPreparationMinutes(totalMinutes: number): number {
    return totalMinutes > DEFAULT_PREPARATION_MINUTES ? DEFAULT_PREPARATION_MINUTES : 0;
}

/**
 * What the total shown to the public leaves once the passengers are prepared. Null while a time is
 * missing, as on a device that has not synced since the preparation time exists, or does not fit.
 */
export function timeOnWaterMinutes(
    totalMinutes: number | null | undefined,
    preparationMinutes: number | null | undefined,
): number | null {
    if (totalMinutes == null || preparationMinutes == null) {
        return null;
    }
    const minutes = totalMinutes - preparationMinutes;

    return minutes > 0 ? minutes : null;
}
