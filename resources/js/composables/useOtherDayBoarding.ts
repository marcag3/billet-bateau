import type { Ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { otherDayOfTrip } from '../utilities/control-panel-day-board';
import { formatSpokenTime, formatYmd, toIsoOrNull } from '../utilities/program-timezone-datetime';
import { useConfirmDialog } from './useConfirmDialog';

type DatedTrip = { scheduled_departure_at: Date | string | null };

/** Nobody boards a trip of another day, past or future, before staff have seen its date. */
export function useOtherDayBoarding(
    programTimezone: Readonly<Ref<string>>,
    nowMs: Readonly<Ref<number>>,
) {
    const { t, locale } = useI18n();
    const { confirm } = useConfirmDialog();

    function otherDayOf(trip: DatedTrip | null | undefined): string | null {
        return trip == null ? null : otherDayOfTrip(trip, programTimezone.value, nowMs.value);
    }

    /** « … c'est celle du vendredi 25 décembre 2026, 11 h. », or an empty text for a trip of today. */
    function otherDayNotice(trip: DatedTrip | null | undefined): string {
        const ymd = otherDayOf(trip);
        if (trip == null || ymd === null) {
            return '';
        }
        const language = String(locale.value);
        return t('programsControl.otherDayNotice', {
            date: formatYmd(ymd, language, { dateStyle: 'full' }),
            time: formatSpokenTime(
                toIsoOrNull(trip.scheduled_departure_at) ?? '',
                programTimezone.value,
                language,
            ),
        });
    }

    function confirmOtherDay(input: {
        trip: DatedTrip;
        guestName: string;
        /** A line after the date. */
        hint?: string;
        onOk: () => Promise<unknown>;
    }): void {
        confirm({
            title: t('programsControl.otherDayTitle'),
            message: [input.guestName, otherDayNotice(input.trip), ...(input.hint ? [input.hint] : [])],
            okLabel: t('programsControl.checkIn'),
            cancelLabel: t('common.cancel'),
            isDestructive: false,
            startsOnCancel: true,
            onOk: input.onOk,
        });
    }

    return { otherDayOf, otherDayNotice, confirmOtherDay };
}
