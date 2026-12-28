import { mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { describe, expect, it } from 'vitest';
import AppTripsCalendarEvent from '../../components/molecules/AppTripsCalendarEvent.vue';
import type { TripCalendarEvent } from '../../composables/useTripsCalendar';
import { quasarOptions } from '../../quasar.options';

const HOUR = 44;
const HALF_HOUR = 24;

function mountEvent({
    columnCount = 1,
    heightPx = HOUR,
    isNarrow = true,
    isCancelled = false,
    laterDayEnd = null as TripCalendarEvent['laterDayEnd'],
}) {
    const event: TripCalendarEvent = {
        id: 'trip-1',
        title: '3 h 16 · Tour · 12 places',
        timeLabel: '3 h 16',
        productName: 'Tour',
        shortDescription: 'Tour',
        description: 'Tour · 12 places',
        isCancelled,
        laterDayEnd,
        date: '2026-06-15',
        time: '03:16',
        startMs: 0,
        durationMinutes: 60,
        columnIndex: 0,
        columnCount,
    };

    return mount(AppTripsCalendarEvent, {
        props: { event, heightPx, isNarrow },
        global: { plugins: [[Quasar, quasarOptions]] },
    });
}

describe('AppTripsCalendarEvent', () => {
    it.each([
        { columnCount: 1, heightPx: HOUR, text: '3 h 16 Tour' },
        { columnCount: 1, heightPx: HALF_HOUR, text: '3 h 16 Tour' },
        { columnCount: 2, heightPx: HOUR, text: '03:16 Tour' },
        { columnCount: 4, heightPx: HOUR, text: '03:16' },
        { columnCount: 4, heightPx: HALF_HOUR, text: '03:16' },
    ])(
        'shows « $text » in a week, with $columnCount side by side on $heightPx px',
        ({ columnCount, heightPx, text }) => {
            const wrapper = mountEvent({ columnCount, heightPx });

            expect(wrapper.text().replace(/\s+/g, ' ')).toBe(text);
            expect(wrapper.attributes('aria-label')).toBe(`${text.split(' Tour')[0]} Tour · 12 places`);
        },
    );

    it.each([
        { heightPx: HOUR, lines: '3' },
        { heightPx: HALF_HOUR, lines: '2' },
    ])('cuts a long name after $lines whole lines on $heightPx px', ({ heightPx, lines }) => {
        const label = mountEvent({ heightPx }).get<HTMLElement>('.line-clamp-\\(--lines\\)');

        expect(label.element.style.getPropertyValue('--lines')).toBe(lines);
    });

    it.each([
        { columnCount: 1, heightPx: HOUR, isNarrow: true },
        { columnCount: 2, heightPx: HOUR, isNarrow: true },
        { columnCount: 4, heightPx: HALF_HOUR, isNarrow: true },
        { columnCount: 4, heightPx: HALF_HOUR, isNarrow: false },
    ])('starts a cancelled trip with its icon, so that a cut never hides it: %o', (options) => {
        const text = mountEvent({ ...options, isCancelled: true }).text();

        expect(text).toMatch(/^event_busy/);
        expect(mountEvent(options).text()).not.toContain('event_busy');
    });

    it.each([
        { columnCount: 2, daysLater: 1, text: '03:16–00:30 Tour' },
        { columnCount: 3, daysLater: 1, text: '03:16–00:30' },
        { columnCount: 3, daysLater: 2, text: '03:16–00:30 +2' },
    ])('shows « $text » beside others when it ends $daysLater days later', ({ columnCount, daysLater, text }) => {
        const wrapper = mountEvent({ columnCount, laterDayEnd: { time: '00:30', daysLater } });

        expect(wrapper.text().replace(/\s+/g, ' ')).toBe(text);
    });

    it('shows every detail in a day', () => {
        expect(mountEvent({ columnCount: 4, isNarrow: false }).text()).toBe('3 h 16 · Tour · 12 places');
    });
});
