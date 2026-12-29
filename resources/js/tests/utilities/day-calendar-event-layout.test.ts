import { describe, expect, it } from "vitest";
import {
    assignOverlappingIntervalColumnLayout,
    calendarOpeningTime,
    computeCalendarEventHeightPx,
    DEFAULT_CALENDAR_EVENT_INTERVAL_MINUTES,
    fitEventText,
    fontSizeToFitTime,
    laterDayEnd,
    normalizeCalendarEventDurationMinutes,
    timeHalves,
    wallClockHmAfterMinutes,
} from "../../utilities/day-calendar-event-layout";

describe("calendarOpeningTime", () => {
    it.each([
        { times: ["14:00", "09:15", "11:00"], opening: "08:15" },
        { times: ["00:30", "10:00"], opening: "00:00" },
        { times: [], opening: "08:00" },
    ])("opens at $opening for $times", ({ times, opening }) => {
        expect(calendarOpeningTime(times)).toBe(opening);
    });
});

describe("normalizeCalendarEventDurationMinutes", () => {
    it("returns positive integers unchanged", () => {
        expect(normalizeCalendarEventDurationMinutes(90)).toBe(90);
        expect(normalizeCalendarEventDurationMinutes(1)).toBe(1);
    });

    it("parses numeric strings", () => {
        expect(normalizeCalendarEventDurationMinutes("60")).toBe(60);
        expect(normalizeCalendarEventDurationMinutes("  45  ")).toBe(45);
    });

    it("truncates toward zero for fractional values", () => {
        expect(normalizeCalendarEventDurationMinutes(90.7)).toBe(90);
        expect(normalizeCalendarEventDurationMinutes("120.9")).toBe(120);
    });

    it("uses fallback for null, undefined, or empty string", () => {
        expect(normalizeCalendarEventDurationMinutes(null)).toBe(
            DEFAULT_CALENDAR_EVENT_INTERVAL_MINUTES,
        );
        expect(normalizeCalendarEventDurationMinutes(undefined)).toBe(
            DEFAULT_CALENDAR_EVENT_INTERVAL_MINUTES,
        );
        expect(normalizeCalendarEventDurationMinutes("")).toBe(
            DEFAULT_CALENDAR_EVENT_INTERVAL_MINUTES,
        );
    });

    it("uses fallback for zero, negative, NaN, or non-numeric strings", () => {
        expect(normalizeCalendarEventDurationMinutes(0)).toBe(
            DEFAULT_CALENDAR_EVENT_INTERVAL_MINUTES,
        );
        expect(normalizeCalendarEventDurationMinutes(-5)).toBe(
            DEFAULT_CALENDAR_EVENT_INTERVAL_MINUTES,
        );
        expect(normalizeCalendarEventDurationMinutes(Number.NaN)).toBe(
            DEFAULT_CALENDAR_EVENT_INTERVAL_MINUTES,
        );
        expect(normalizeCalendarEventDurationMinutes("abc")).toBe(
            DEFAULT_CALENDAR_EVENT_INTERVAL_MINUTES,
        );
    });

    it("respects custom fallback minutes", () => {
        expect(normalizeCalendarEventDurationMinutes(null, 15)).toBe(15);
        expect(normalizeCalendarEventDurationMinutes(0, 45)).toBe(45);
    });
});

describe("assignOverlappingIntervalColumnLayout", () => {
    const d = "2026-05-10";

    it("places simultaneous events side-by-side", () => {
        const out = assignOverlappingIntervalColumnLayout([
            { date: d, time: "10:00", durationMinutes: 60, id: "a" },
            { date: d, time: "10:00", durationMinutes: 60, id: "b" },
        ]);
        expect(out.map((e) => e.columnCount)).toEqual([2, 2]);
        expect(new Set(out.map((e) => e.columnIndex))).toEqual(new Set([0, 1]));
    });

    it("does not split adjacent 30-minute slots (half-open intervals)", () => {
        const out = assignOverlappingIntervalColumnLayout([
            { date: d, time: "10:00", durationMinutes: 30, id: "a" },
            { date: d, time: "10:30", durationMinutes: 30, id: "b" },
        ]);
        expect(out.map((e) => [e.columnIndex, e.columnCount])).toEqual([
            [0, 1],
            [0, 1],
        ]);
    });

    it("splits when a longer first slot overlaps a later start time", () => {
        const out = assignOverlappingIntervalColumnLayout([
            { date: d, time: "10:00", durationMinutes: 90, id: "a" },
            { date: d, time: "10:30", durationMinutes: 30, id: "b" },
        ]);
        expect(out.map((e) => e.columnCount)).toEqual([2, 2]);
        expect(new Set(out.map((e) => e.columnIndex))).toEqual(new Set([0, 1]));
    });

    it("uses independent columns for separate non-overlapping clusters", () => {
        const out = assignOverlappingIntervalColumnLayout([
            { date: d, time: "10:00", durationMinutes: 30, id: "a" },
            { date: d, time: "14:00", durationMinutes: 30, id: "b" },
        ]);
        expect(out.map((e) => [e.columnIndex, e.columnCount])).toEqual([
            [0, 1],
            [0, 1],
        ]);
    });

    it("preserves input order", () => {
        const out = assignOverlappingIntervalColumnLayout([
            { date: d, time: "10:00", durationMinutes: 60, id: "first" },
            { date: d, time: "10:00", durationMinutes: 60, id: "second" },
        ]);
        expect(out.map((e) => e.id)).toEqual(["first", "second"]);
    });

    it("uses startMs when provided", () => {
        const t0 = new Date(`${d}T10:00:00`).getTime();
        const t1 = new Date(`${d}T10:30:00`).getTime();
        const out = assignOverlappingIntervalColumnLayout([
            {
                date: d,
                time: "ignored",
                durationMinutes: 90,
                startMs: t0,
                id: "a",
            },
            {
                date: d,
                time: "ignored",
                durationMinutes: 30,
                startMs: t1,
                id: "b",
            },
        ]);
        expect(out.map((e) => e.columnCount)).toEqual([2, 2]);
    });
});

describe("wallClockHmAfterMinutes", () => {
    it("adds minutes within the same day", () => {
        expect(wallClockHmAfterMinutes("10:00", 120)).toBe("12:00");
        expect(wallClockHmAfterMinutes("10:30", 90)).toBe("12:00");
    });
});

describe("computeCalendarEventHeightPx", () => {
    const scope = {
        timeStartPos(time: string): number {
            const [h, m] = time.split(":").map(Number);
            return ((h * 60 + m) / 30) * 22;
        },
        timeDurationHeight(minutes: number): number {
            return (minutes / 30) * 22;
        },
    };

    it("spans two hours as four 30-minute intervals", () => {
        expect(computeCalendarEventHeightPx(scope, "10:00", 120)).toBe(88);
    });

    it("matches timeDurationHeight for one hour", () => {
        expect(computeCalendarEventHeightPx(scope, "10:00", 60)).toBe(44);
    });

    it.each([
        { time: "22:00", minutes: 120, height: 88 },
        { time: "23:00", minutes: 90, height: 44 },
        { time: "10:00", minutes: 25 * 60, height: 14 * 44 },
        { time: "10:00", minutes: 48 * 60, height: 14 * 44 },
    ])("stops at midnight for $minutes minutes from $time", ({ time, minutes, height }) => {
        expect(computeCalendarEventHeightPx(scope, time, minutes)).toBe(height);
    });
});

describe("laterDayEnd", () => {
    const start = Date.parse("2026-06-22T03:00:00Z"); // Sunday at 23:00 in Toronto

    it.each([
        { minutes: 60, end: null },
        { minutes: 0, end: null },
        { minutes: 90, end: { iso: "2026-06-22T04:30:00.000Z", daysLater: 1 } },
        { minutes: 24 * 60 + 60, end: { iso: "2026-06-23T04:00:00.000Z", daysLater: 2 } },
        { minutes: 48 * 60, end: { iso: "2026-06-24T03:00:00.000Z", daysLater: 2 } },
    ])("gives $end after $minutes minutes, in the timezone of the program", ({ minutes, end }) => {
        expect(laterDayEnd(start, minutes, "America/Toronto")).toEqual(end);
    });
});

describe("fitEventText", () => {
    it.each([
        { heightPx: 46, fontPx: 10, linePx: 11, lines: 4, fontSize: "10px", lineHeight: "11px" },
        { heightPx: 24, fontPx: 20, linePx: 22, lines: 1, fontSize: "20px", lineHeight: "22px" },
        { heightPx: 24, fontPx: 40, linePx: 44, lines: 1, fontSize: "20px", lineHeight: "22px" },
    ])(
        "shows $lines whole lines of $linePx px in $heightPx px, smaller when even one is too tall",
        ({ heightPx, fontPx, linePx, lines, fontSize, lineHeight }) => {
            expect(fitEventText(heightPx, { fontPx, linePx })).toEqual({
                lines,
                style: { "--lines": lines, fontSize, lineHeight },
            });
        },
    );
});

describe("fontSizeToFitTime", () => {
    // Measured in Chromium, as a part of the size of the text.
    it.each([
        { time: "03 h 16", width: 3.54 },
        { time: "9:16 a.m.", width: 4.31 },
        { time: "10:48 p.m.", width: 4.96 },
        { time: "11:30", width: 2.7 },
    ])("leaves the width of « $time » in its block", ({ time, width }) => {
        const [, share] = /^min\(1em, ([\d.]+)cqi\)$/.exec(fontSizeToFitTime([time])) ?? [];

        expect((Number(share) / 100) * width).toBeLessThanOrEqual(1);
        expect((Number(share) / 100) * width).toBeGreaterThan(0.85);
    });
});

describe("timeHalves", () => {
    it.each([
        { time: "03 h 16", halves: ["03 h", "16"] },
        { time: "10:48 p.m.", halves: ["10:48", "p.m."] },
        { time: "10:48\u202fp.m.", halves: ["10:48", "p.m."] },
        { time: "10:48", halves: ["10:48"] },
    ])("breaks « $time » only before its last part", ({ time, halves }) => {
        expect(timeHalves(time)).toEqual(halves);
    });
});
