import { isoToProgramDateAndTime, programWallClockToIso } from './program-timezone-datetime';

/**
 * Map a stored instant to a `datetime-local` input value, in the program's timezone.
 */
export function instantToProgramInputValue(
    instant: Date | string | null | undefined,
    timezone: string,
): string {
    const { date, time } = isoToProgramDateAndTime(String(instant ?? ''), timezone);

    return date === '' ? '' : `${date}T${time}`;
}

/**
 * Instant to save for a `datetime-local` value read in the program's timezone: `null` when the
 * field was emptied, `undefined` when it still shows the stored instant. The input stops at the
 * minute, so converting an untouched value would lose the stored seconds.
 */
export function changedProgramInputToIso(
    value: string | null | undefined,
    storedInstant: Date | string | null | undefined,
    timezone: string,
): string | null | undefined {
    const input = String(value ?? '').trim();
    if (input === instantToProgramInputValue(storedInstant, timezone)) {
        return undefined;
    }
    if (input === '') {
        return null;
    }
    const { date, time } = splitLocalDatetimeInputToDateAndTime(input);

    return programWallClockToIso(date, time, timezone);
}

/**
 * Split a `datetime-local` style value (`YYYY-MM-DDTHH:mm` or `YYYY-MM-DDTHH:mm:ss`) into date and time parts.
 */
export function splitLocalDatetimeInputToDateAndTime(value: string): {
    date: string;
    time: string;
} {
    const v = String(value).trim();
    if (v === "") {
        return { date: "", time: "" };
    }
    const tIndex = v.indexOf("T");
    if (tIndex === -1) {
        return { date: v, time: "" };
    }
    const date = v.slice(0, tIndex);
    let time = v.slice(tIndex + 1);
    if (time.length >= 8 && time[2] === ":" && time[5] === ":") {
        time = time.slice(0, 5);
    }
    return { date, time };
}

/**
 * Combine local date (`YYYY-MM-DD`) and time (`HH:mm` or `HH:mm:ss`) for `Date` parsing / ISO conversion.
 */
export function composeLocalDatetimeFromParts(
    date: string,
    time: string,
): string {
    const d = String(date).trim();
    let t = String(time).trim();
    if (t.length === 5 && t[2] === ":") {
        t = `${t}:00`;
    }
    return `${d}T${t}`;
}

/**
 * Normalize a time string from `<input type="time">` (HH:MM) to the canonical
 * `HH:MM:SS` format used for storage and backend validation.
 */
export function normalizeTime(val: string): string {
    // Accept HH:MM from time input, ensure HH:MM:SS
    if (val.length === 5 && val[2] === ":") {
        return val + ":00";
    }
    // Already HH:MM:SS
    if (val.length === 8 && val[2] === ":" && val[5] === ":") {
        return val;
    }
    return val;
}
