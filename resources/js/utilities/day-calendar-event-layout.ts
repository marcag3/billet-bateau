/**
 * Layout helpers for QCalendar day-body overlays: column assignment for
 * overlapping intervals and absolute positioning.
 */

import { toTimezoneDateYmd } from "./program-timezone-datetime";

export interface DayCalendarLayoutColumns {
    columnIndex: number;
    columnCount: number;
}

export interface DayCalendarEventPositionScope {
    timeStartPos: (time: string, clamp?: boolean) => number | false;
    timeDurationHeight: (minutes: number) => number;
}

/** Fallback height when route duration is missing or invalid (matches QCalendar interval). */
export const DEFAULT_CALENDAR_EVENT_INTERVAL_MINUTES = 30;

const DEFAULT_MIN_EVENT_HEIGHT_PX = 24;

const DAY_MINUTES = 24 * 60;
const MINUTE_MS = 60_000;

/**
 * The end of an event that goes on after its day, which is all that a calendar draws of it. Null when it ends on
 * its day, at midnight included.
 */
export function laterDayEnd(
    startMs: number,
    durationMinutes: number,
    timezone: string,
): { iso: string; daysLater: number } | null {
    const dayOf = (ms: number) =>
        Date.parse(String(toTimezoneDateYmd(new Date(ms).toISOString(), timezone)));
    const endMs = startMs + durationMinutes * MINUTE_MS;
    if (durationMinutes <= 0 || dayOf(endMs - 1) === dayOf(startMs)) {
        return null;
    }
    return {
        iso: new Date(endMs).toISOString(),
        daysLater: Math.round((dayOf(endMs) - dayOf(startMs)) / (DAY_MINUTES * MINUTE_MS)),
    };
}

/** The end of « 23:30–00:30 », where a block has no room for a sentence: « 14:00 +2 » when it is not the next day. */
export function shortLaterDayEnd({ time, daysLater }: { time: string; daysLater: number }): string {
    return daysLater === 1 ? time : `${time} +${daysLater}`;
}

/** `HH:mm` + minutes, wrapping at 24h (calendar day view). */
export function wallClockHmAfterMinutes(time: string, minutes: number): string {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(time).trim());
    if (match == null) {
        return time;
    }
    const total = Number(match[1]) * 60 + Number(match[2]) + minutes;
    const wrapped = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
    const h = Math.floor(wrapped / 60);
    const m = wrapped % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

const OPENING_MINUTES_BEFORE_FIRST_EVENT = 60;
const OPENING_TIME_WITHOUT_EVENT = "08:00";

/**
 * Where a grid of hours opens: an hour before its earliest event (`HH:mm`), whatever its day, but not
 * before midnight.
 */
export function calendarOpeningTime(eventTimes: readonly string[]): string {
    const earliest = [...eventTimes].sort()[0];
    if (earliest === undefined) {
        return OPENING_TIME_WITHOUT_EVENT;
    }
    return earliest < "01:00"
        ? "00:00"
        : wallClockHmAfterMinutes(earliest, -OPENING_MINUTES_BEFORE_FIRST_EVENT);
}

/**
 * Event bar height in pixels using the same scale as {@link DayCalendarEventPositionScope.timeStartPos}.
 * Prefer this over {@link DayCalendarEventPositionScope.timeDurationHeight} so bar height matches
 * the rendered interval grid when QCalendar's body metrics differ from interval-height alone.
 * The bar stops at midnight, where the grid ends.
 */
export function computeCalendarEventHeightPx(
    scope: DayCalendarEventPositionScope,
    startTime: string,
    durationMinutes: number,
    minHeightPx: number = DEFAULT_MIN_EVENT_HEIGHT_PX,
): number {
    const top = scope.timeStartPos(startTime, true);
    if (top === false) {
        return Math.max(scope.timeDurationHeight(durationMinutes), minHeightPx);
    }
    const [hour, minute] = startTime.split(":").map(Number);
    const endTime =
        hour * 60 + minute + durationMinutes >= DAY_MINUTES
            ? "24:00"
            : wallClockHmAfterMinutes(startTime, durationMinutes);
    const bottom = scope.timeStartPos(endTime, true);
    if (bottom === false || bottom <= top) {
        return Math.max(scope.timeDurationHeight(durationMinutes), minHeightPx);
    }
    return Math.max(bottom - top, minHeightPx);
}

interface EventTextSize {
    fontPx: number;
    linePx: number;
}

/** A size given for the default text of a browser, which grows with the one that people choose. */
export function scaledTextSize({ fontPx, linePx }: EventTextSize): EventTextSize {
    const scale = (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16;

    return { fontPx: fontPx * scale, linePx: linePx * scale };
}

/** The text of an event in a grid that is a day wide. */
export const DAY_EVENT_TEXT: EventTextSize = { fontPx: 12, linePx: 15 };

const EVENT_BORDERS_PX = 2;

/**
 * How many lines of text to show in an event, whose height does not follow its text: the next one would be cut in two.
 * When even one is too tall, it gets smaller. Give the button of the event this style, which has the size that the
 * lines were counted with, and no vertical padding.
 */
export function fitEventText(
    heightPx: number,
    { fontPx, linePx }: EventTextSize,
): { lines: number; style: Record<string, string | number> } {
    const roomPx = heightPx - EVENT_BORDERS_PX;
    const lines = Math.max(1, Math.floor(roomPx / linePx));
    const scale = Math.min(1, roomPx / linePx);

    return { lines, style: { "--lines": lines, fontSize: `${fontPx * scale}px`, lineHeight: `${linePx * scale}px` } };
}

/** At least the width of a time in most fonts, as a part of the size of its text. */
function timeWidthEm(time: string): number {
    const digits = time.replace(/\D/g, "").length;

    return digits * 0.65 + (time.length - digits) * 0.4;
}

/**
 * The size of a text whose block shows each of these parts of a time whole, on one line, however narrow it is, beside
 * something of `besideEm`. The block is the closest container (`@container`).
 */
export function fontSizeToFitTime(parts: string[], besideEm = 0): string {
    return `min(1em, ${(100 / (Math.max(...parts.map(timeWidthEm)) + besideEm)).toFixed(1)}cqi)`;
}

/** « 03 h » and « 16 », or « 10:48 » and « p.m. »: where a time reads best on two lines. */
export function timeHalves(time: string): string[] {
    return time.split(/\s(?=\S+$)/);
}

const DEFAULT_INSET_PX = 2;
const DEFAULT_GAP_PX = 2;

/**
 * Normalize route duration (minutes) for calendar bar height.
 * Non-finite, non-positive, or missing values use {@link DEFAULT_CALENDAR_EVENT_INTERVAL_MINUTES}.
 */
export function normalizeCalendarEventDurationMinutes(
    raw: unknown,
    fallbackMinutes: number = DEFAULT_CALENDAR_EVENT_INTERVAL_MINUTES,
): number {
    if (raw == null || raw === "") {
        return fallbackMinutes;
    }
    const n =
        typeof raw === "number" ? raw : Number(String(raw).trim());
    if (!Number.isFinite(n)) {
        return fallbackMinutes;
    }
    const truncated = Math.trunc(n);
    if (truncated < 1) {
        return fallbackMinutes;
    }
    return truncated;
}

/** Input for interval-aware column layout (day-body overlays). */
export type CalendarIntervalColumnInput = {
    date: string;
    time: string;
    durationMinutes: number;
    /**
     * Epoch ms at interval start. When set (e.g. from `Date.getTime()`), avoids
     * reparsing `date` + `time` and keeps consistency with trip departures.
     */
    startMs?: number;
};

function calendarIntervalMs(ev: CalendarIntervalColumnInput): {
    startMs: number;
    endMs: number;
} {
    const startMs =
        ev.startMs ??
        new Date(`${ev.date}T${ev.time}:00`).getTime();
    const endMs = startMs + ev.durationMinutes * 60 * 1000;
    return { startMs, endMs };
}

function intervalsOverlap(
    aStart: number,
    aEnd: number,
    bStart: number,
    bEnd: number,
): boolean {
    return aStart < bEnd && bStart < aEnd;
}

/**
 * Assigns horizontal columns for events whose **[start, end)** intervals overlap
 * (half-open). Events in separate overlap clusters each get `columnCount`
 * sized to that cluster; non-overlapping events use full width (`columnCount`
 * 1). Preserves input order.
 *
 * Replaces same-start-only grouping: variable-duration bars need this so a long
 * trip starting at 10:00 does not cover a 10:30 trip in the same column.
 */
export function assignOverlappingIntervalColumnLayout<
    T extends CalendarIntervalColumnInput,
>(events: readonly T[]): Array<T & DayCalendarLayoutColumns> {
    if (events.length === 0) {
        return [];
    }

    type Annotated = {
        ev: T;
        startMs: number;
        endMs: number;
    };

    const annotated: Annotated[] = events.map((ev) => {
        const { startMs, endMs } = calendarIntervalMs(ev);
        return { ev, startMs, endMs };
    });

    const n = annotated.length;
    const adj: number[][] = Array.from({ length: n }, () => []);

    for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
            const a = annotated[i];
            const b = annotated[j];
            if (
                intervalsOverlap(
                    a.startMs,
                    a.endMs,
                    b.startMs,
                    b.endMs,
                )
            ) {
                adj[i].push(j);
                adj[j].push(i);
            }
        }
    }

    const visited = new Array<boolean>(n).fill(false);
    const components: number[][] = [];

    function dfs(u: number, acc: number[]): void {
        visited[u] = true;
        acc.push(u);
        for (const v of adj[u]) {
            if (!visited[v]) {
                dfs(v, acc);
            }
        }
    }

    for (let i = 0; i < n; i++) {
        if (!visited[i]) {
            const comp: number[] = [];
            dfs(i, comp);
            components.push(comp);
        }
    }

    const columnIndexByIdx = new Array<number>(n);
    const columnCountByIdx = new Array<number>(n);

    for (const comp of components) {
        const sortedByTime = [...comp].sort((ai, bi) => {
            const a = annotated[ai];
            const b = annotated[bi];
            if (a.startMs !== b.startMs) {
                return a.startMs - b.startMs;
            }
            return a.endMs - b.endMs;
        });

        const assignedColumn = new Map<number, number>();

        for (const itemIdx of sortedByTime) {
            const { startMs, endMs } = annotated[itemIdx];
            const used = new Set<number>();
            for (const otherIdx of comp) {
                if (otherIdx === itemIdx) {
                    continue;
                }
                if (
                    !intervalsOverlap(
                        startMs,
                        endMs,
                        annotated[otherIdx].startMs,
                        annotated[otherIdx].endMs,
                    )
                ) {
                    continue;
                }
                const col = assignedColumn.get(otherIdx);
                if (col !== undefined) {
                    used.add(col);
                }
            }
            let c = 0;
            while (used.has(c)) {
                c++;
            }
            assignedColumn.set(itemIdx, c);
        }

        let maxCol = 0;
        for (const itemIdx of comp) {
            maxCol = Math.max(maxCol, assignedColumn.get(itemIdx) ?? 0);
        }
        const columnCount = maxCol + 1;
        for (const itemIdx of comp) {
            columnIndexByIdx[itemIdx] = assignedColumn.get(itemIdx) ?? 0;
            columnCountByIdx[itemIdx] = columnCount;
        }
    }

    return annotated.map((row, idx) => ({
        ...row.ev,
        columnIndex: columnIndexByIdx[idx],
        columnCount: columnCountByIdx[idx],
    }));
}

/**
 * Absolute positioning for an event inside `#day-body`: top from interval,
 * width split by column with small gaps, fixed height to avoid bleeding into
 * the next row.
 */
export function computeDayCalendarEventPositionStyle(
    scope: DayCalendarEventPositionScope,
    params: {
        time: string;
        columnIndex: number;
        columnCount: number;
        /** Trip / route duration in minutes (bar height). */
        durationMinutes?: number;
        insetPx?: number;
        gapPx?: number;
    },
): Record<string, string> {
    const durationMinutes =
        params.durationMinutes ?? DEFAULT_CALENDAR_EVENT_INTERVAL_MINUTES;
    const insetPx = params.insetPx ?? DEFAULT_INSET_PX;
    const gapPx = params.gapPx ?? DEFAULT_GAP_PX;

    const top = scope.timeStartPos(params.time, true);
    const topPx = top === false ? 0 : top;
    const heightPx = computeCalendarEventHeightPx(
        scope,
        params.time,
        durationMinutes,
    );

    const n = Math.max(1, params.columnCount);
    const i = Math.min(Math.max(0, params.columnIndex), n - 1);

    const fixedHorizontalPx = 2 * insetPx + (n - 1) * gapPx;

    const left = `calc(${insetPx}px + ${i} * ((100% - ${fixedHorizontalPx}px) / ${n} + ${gapPx}px))`;
    const width = `calc((100% - ${fixedHorizontalPx}px) / ${n})`;

    return {
        position: "absolute",
        left,
        width,
        top: `${topPx}px`,
        height: `${heightPx}px`,
        zIndex: "1",
        boxSizing: "border-box",
    };
}
