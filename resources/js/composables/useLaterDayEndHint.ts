import { computed, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import { useI18n } from 'vue-i18n';
import { laterDayEnd, normalizeCalendarEventDurationMinutes } from '../utilities/day-calendar-event-layout';
import { formatIsoInTimezone, isValidCalendarDateYmd, programWallClockToIso } from '../utilities/program-timezone-datetime';
import { slotProduct, slotTimeHm } from '../utilities/template-day-slot';
import { isValidTimeHm } from '../utilities/trip-departure-query';
import { useProgramProductDetails } from './useProgramProductDetails';

/**
 * « Fin le lendemain à 00 h 30. », under the time of a departure that is being typed: its block in the calendar stops
 * at midnight, and may be too small to say when it ends. Undefined when it ends on its day, or when nobody knows.
 */
export function useLaterDayEndHint(
    programId: MaybeRefOrGetter<string>,
    departure: () => { date: string; time: string; timezone: string; productId: string | null },
): ComputedRef<string | undefined> {
    const { t, locale } = useI18n();
    const { products, waterRoute } = useProgramProductDetails(programId);

    return computed(() => {
        const { date, time, timezone, productId } = departure();
        const product = products.value === null ? undefined : slotProduct({ product_id: productId }, products.value);
        const timeHm = slotTimeHm(time);
        if (product === undefined || !isValidCalendarDateYmd(date) || !isValidTimeHm(timeHm)) {
            return undefined;
        }

        const end = laterDayEnd(
            Date.parse(programWallClockToIso(date, timeHm, timezone)),
            normalizeCalendarEventDurationMinutes(waterRoute(product)?.duration_minutes, 0),
            timezone,
        );
        if (end === null) {
            return undefined;
        }
        const endTime = formatIsoInTimezone(end.iso, timezone, locale.value === 'fr' ? 'fr-CA' : 'en-CA', {
            timeStyle: 'short',
        });

        return t('tripsList.endsLaterDay', { time: endTime, count: end.daysLater }, end.daysLater);
    });
}
