import type { LocationQueryValue } from "vue-router";

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const HM_RE = /^\d{2}:\d{2}$/;

/**
 * True when `s` is a valid calendar date in `YYYY-MM-DD` (local components).
 */
export function isValidCalendarDateYmd(s: string): boolean {
    const v = s.trim();
    if (!YMD_RE.test(v)) {
        return false;
    }
    const [y, m, d] = v.split("-").map((x) => Number(x));
    const dt = new Date(y, m - 1, d);
    return (
        dt.getFullYear() === y &&
        dt.getMonth() === m - 1 &&
        dt.getDate() === d
    );
}

/**
 * True when `s` is a valid 24h clock time `HH:mm`.
 */
export function isValidTimeHm(s: string): boolean {
    const v = s.trim();
    if (!HM_RE.test(v)) {
        return false;
    }
    const [h, mm] = v.split(":").map((x) => Number(x));
    return h >= 0 && h <= 23 && mm >= 0 && mm <= 59;
}

function toYmd(d: Date): string {
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

function toHm(d: Date): string {
    const h = String(d.getUTCHours()).padStart(2, "0");
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    return `${h}:${mm}`;
}

export interface DepartureParts {
    date: string;
    time: string;
}

/**
 * Rounds a date/time pair to the nearest interval in minutes, whatever the timezone of the device.
 * Returns `null` when input is invalid.
 */
export function roundDepartureToNearestMinutes(
    dateYmd: string,
    timeHm: string,
    intervalMinutes: number,
): DepartureParts | null {
    if (
        !isValidCalendarDateYmd(dateYmd) ||
        !isValidTimeHm(timeHm) ||
        !Number.isInteger(intervalMinutes) ||
        intervalMinutes <= 0
    ) {
        return null;
    }

    const [year, month, day] = dateYmd.split("-").map((x) => Number(x));
    const [hour, minute] = timeHm.split(":").map((x) => Number(x));
    const rawMs = Date.UTC(year, month - 1, day, hour, minute);
    const intervalMs = intervalMinutes * 60 * 1000;
    const rounded = new Date(Math.round(rawMs / intervalMs) * intervalMs);

    return {
        date: toYmd(rounded),
        time: toHm(rounded),
    };
}

function pickQueryString(
    raw: LocationQueryValue | LocationQueryValue[] | undefined,
): string {
    if (raw == null) {
        return "";
    }
    if (Array.isArray(raw)) {
        return String(raw[0] ?? "").trim();
    }
    return String(raw).trim();
}

export interface TripCreateDepartureQuery {
    scheduledDepartureDate: string;
    scheduledDepartureTime: string;
}

/**
 * Reads `departureDate` / `departureTime` from the route query for trip create prefill.
 * Malformed values are ignored (treated as empty).
 */
export function parseTripCreateDepartureQuery(
    query: Record<string, LocationQueryValue | LocationQueryValue[] | undefined>,
): TripCreateDepartureQuery | null {
    const dateRaw = pickQueryString(query.departureDate);
    const timeRaw = pickQueryString(query.departureTime);

    const scheduledDepartureDate =
        dateRaw.length > 0 && isValidCalendarDateYmd(dateRaw) ? dateRaw : "";
    const scheduledDepartureTime =
        timeRaw.length > 0 && isValidTimeHm(timeRaw) ? timeRaw : "";

    if (scheduledDepartureDate === "" && scheduledDepartureTime === "") {
        return null;
    }

    return { scheduledDepartureDate, scheduledDepartureTime };
}
