import { vi } from 'vitest';

/**
 * Vitest-only Leaflet stub (see `vite.config.ts` resolve alias when `VITEST` is set).
 */
export const leafletClickHandlers: Array<
    (e: { latlng: { lng: number; lat: number } }) => void
> = [];

const latLngOf = (lat: number, lng: number) => ({
    lat,
    lng,
    equals: (other: { lat: number; lng: number }, maxMargin = 1e-9) =>
        Math.max(Math.abs(lat - other.lat), Math.abs(lng - other.lng)) <= maxMargin,
});

let center = latLngOf(0, 0);
let mapHandlers: Record<string, Array<() => void>> = {};

export function resetLeafletTestHarness(): void {
    leafletClickHandlers.length = 0;
    center = latLngOf(0, 0);
    mapHandlers = {};
}

/** Moves the center as a drag or the wheel does, with the events of the real map. */
export function simulateLeafletMapMove(lng: number, lat: number, events: string[] = ['movestart']): void {
    events.flatMap((name) => mapHandlers[name] ?? []).forEach((fn) => fn());
    center = latLngOf(lat, lng);
}

export function simulateLeafletMapClick(lng: number, lat: number): void {
    const e = { latlng: { lng, lat } };
    for (const fn of leafletClickHandlers) {
        fn(e);
    }
}

const MockLayer = {
    addTo: vi.fn(function addTo(this: unknown) {
        return this;
    }),
};

export const map = vi.fn(() => {
    const api = {
        on: vi.fn((ev: string, fn: (e: unknown) => void) => {
            if (ev === 'click') {
                leafletClickHandlers.push(
                    fn as (e: { latlng: { lng: number; lat: number } }) => void,
                );
            }
            (mapHandlers[ev] ??= []).push(fn as () => void);
        }),
        off: vi.fn(),
        remove: vi.fn(),
        removeLayer: vi.fn(),
        fitBounds: vi.fn(),
        setView: vi.fn(function setView(this: typeof api) {
            return this;
        }),
        getCenter: vi.fn(() => center),
        getZoom: vi.fn(() => 12),
        invalidateSize: vi.fn(),
        dragging: { disable: vi.fn(), enable: vi.fn() },
        doubleClickZoom: { disable: vi.fn(), enable: vi.fn() },
        scrollWheelZoom: { disable: vi.fn(), enable: vi.fn() },
        boxZoom: { disable: vi.fn(), enable: vi.fn() },
        keyboard: { disable: vi.fn(), enable: vi.fn() },
        tap: { disable: vi.fn(), enable: vi.fn() },
    };
    return api;
});

export const tileLayer = vi.fn(() => ({ addTo: vi.fn() }));
export const latLng = vi.fn(latLngOf);
export const latLngBounds = vi.fn(() => ({}));
export const polyline = vi.fn(() => ({ ...MockLayer }));
export const circleMarker = vi.fn(() => ({ ...MockLayer }));
export const divIcon = vi.fn(() => ({}));
export const marker = vi.fn(() => ({ ...MockLayer }));
