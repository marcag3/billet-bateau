/** Height of the boat of a trip card. It gets longer when the passengers need more room. */
export const CONTROL_PANEL_TRIP_CARD_MIN_HEIGHT_PX = 720;

/** Trip card width from the 5:12 aspect ratio at the minimum height. */
export const CONTROL_PANEL_TRIP_CARD_WIDTH_PX = Math.round(
    CONTROL_PANEL_TRIP_CARD_MIN_HEIGHT_PX * (5 / 12),
);

/** Id of the section of a trip on the page. It never changes, so a link or a script can go to it. */
export function controlPanelTripSectionId(tripId: string): string {
    return `trip-${tripId}`;
}

const HULL_WIDTH_UNITS = 200;

/**
 * Boat outline for a card of this height. The bow and the stern keep their shape: a longer boat gets
 * straight sides at its widest point.
 */
export function tripCardHull(cardHeightPx: number): { viewBox: string; path: string } {
    const height = Math.max(cardHeightPx, CONTROL_PANEL_TRIP_CARD_MIN_HEIGHT_PX);
    const unitsPerPx = HULL_WIDTH_UNITS / CONTROL_PANEL_TRIP_CARD_WIDTH_PX;
    const extra = (height - CONTROL_PANEL_TRIP_CARD_MIN_HEIGHT_PX) * unitsPerPx;
    const y = (units: number): number => units + extra;

    return {
        viewBox: `0 0 ${HULL_WIDTH_UNITS} ${height * unitsPerPx}`,
        path:
            `M 100 12 C 55 35, 16 130, 16 250 V ${y(250)} ` +
            `C 16 ${y(350)}, 40 ${y(430)}, 60 ${y(455)} C 70 ${y(462)}, 85 ${y(466)}, 100 ${y(466)} ` +
            `C 115 ${y(466)}, 130 ${y(462)}, 140 ${y(455)} C 160 ${y(430)}, 184 ${y(350)}, 184 ${y(250)} ` +
            'V 250 C 184 130, 145 35, 100 12 Z',
    };
}
