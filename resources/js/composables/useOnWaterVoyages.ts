import { computed, type Ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useLiveQuery } from './useLiveQuery';
import { eq } from '@tanstack/db';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import type { PowerSyncCollectionKey } from '../powersync/collection-factories';
import { liveQueryRows } from '../powersync/live-query-casts';
import {
    formatSpokenTime,
    formatYmd,
    programTodayYmd,
    toIsoOrNull,
    toTimezoneDateYmd,
} from '../utilities/program-timezone-datetime';
import { useCurrentTime } from './useCurrentTime';

type NamedRow = { id: string; name: string };
type AssignmentRow = { voyage_id: string | null; id: string | null; name: string | null };
type VoyageRow = {
    id: string;
    trip_id: string | null;
    started_at: Date | string | null;
    /** Undefined when the trip is not on the device anymore. */
    trip_row_id: string | undefined;
    scheduled_departure_at: Date | string | null | undefined;
    product_name: string | null | undefined;
};

export type OnWaterVoyage = {
    id: string;
    tripId: string | null;
    boats: NamedRow[];
    guides: NamedRow[];
    /** « sur l'eau depuis 11 h » */
    sinceLabel: string;
    /** « Avec la sortie de 11 h, Rabaska · Boucle » */
    tripLabel: string;
};

/**
 * The boats and guides on the water, from the data of the device, on any day. A boat or a guide belongs to one
 * program, so the active one is enough.
 */
export function useOnWaterVoyages(timezone: Readonly<Ref<string>>) {
    const { collections, failedLists } = getAppPowerSyncContext();
    const { t, locale } = useI18n();
    const nowMs = useCurrentTime();

    const { data: voyagesRaw } = useLiveQuery(
        (qb) => {
            const voyages = collections.voyages.value;
            const trips = collections.trips.value;
            const products = collections.products.value;
            if (!voyages || !trips || !products) {
                return undefined;
            }
            return qb
                .from({ v: voyages })
                .leftJoin({ trip: trips }, ({ v, trip }) => eq(v.trip_id, trip.id))
                .leftJoin({ product: products }, ({ trip, product }) => eq(trip?.product_id, product.id))
                .where(({ v }) => eq(v.status, 'underway'))
                .select(({ v, trip, product }) => ({
                    id: v.id,
                    trip_id: v.trip_id,
                    started_at: v.started_at,
                    trip_row_id: trip?.id,
                    scheduled_departure_at: trip?.scheduled_departure_at,
                    product_name: product?.name,
                }));
        },
        [collections.voyages, collections.trips, collections.products],
    );

    const { data: boatsRaw } = useLiveQuery(
        (qb) => {
            const pivots = collections.voyage_boat.value;
            const boats = collections.boats.value;
            return pivots && boats
                ? qb
                      .from({ vb: pivots })
                      .innerJoin({ b: boats }, ({ vb, b }) => eq(vb.boat_id, b.id))
                      .select(({ vb, b }) => ({ voyage_id: vb.voyage_id, id: b.id, name: b.name }))
                : undefined;
        },
        [collections.voyage_boat, collections.boats],
    );

    const { data: guidesRaw } = useLiveQuery(
        (qb) => {
            const pivots = collections.voyage_guide.value;
            const guides = collections.guides.value;
            return pivots && guides
                ? qb
                      .from({ vg: pivots })
                      .innerJoin({ g: guides }, ({ vg, g }) => eq(vg.guide_id, g.id))
                      .select(({ vg, g }) => ({ voyage_id: vg.voyage_id, id: g.id, name: g.name }))
                : undefined;
        },
        [collections.voyage_guide, collections.guides],
    );

    /** The day is null when it is today, and has its year when it is not this one. */
    function spokenMoment(value: Date | string | null | undefined): { date: string | null; time: string } | null {
        const iso = toIsoOrNull(value);
        const ymd = toTimezoneDateYmd(iso ?? '', timezone.value);
        if (iso === null || ymd === null) {
            return null;
        }
        const today = programTodayYmd(timezone.value, nowMs.value);
        const isThisYear = ymd.slice(0, 4) === today.slice(0, 4);
        return {
            date:
                ymd === today
                    ? null
                    : formatYmd(ymd, String(locale.value), {
                          day: 'numeric',
                          month: 'long',
                          ...(!isThisYear && { year: 'numeric' }),
                      }),
            time: formatSpokenTime(iso, timezone.value, String(locale.value)),
        };
    }

    function sinceLabel(voyage: VoyageRow): string {
        const since = spokenMoment(voyage.started_at);
        if (since === null) {
            return t('programsControl.onWater');
        }
        return since.date === null
            ? t('programsControl.onWaterSince', { time: since.time })
            : t('programsControl.onWaterSinceDay', { date: since.date, time: since.time });
    }

    function tripLabel(voyage: VoyageRow): string {
        const departure = spokenMoment(voyage.scheduled_departure_at);
        if (voyage.trip_row_id === undefined || departure === null) {
            return t('programsControl.onWaterTripDeleted');
        }
        const product = voyage.product_name ?? '—';
        return departure.date === null
            ? t('programsControl.onWaterTrip', { time: departure.time, product })
            : t('programsControl.onWaterTripDay', { date: departure.date, time: departure.time, product });
    }

    function assignedTo(voyageId: string, rows: AssignmentRow[]): NamedRow[] {
        return rows
            .filter((row) => row.voyage_id === voyageId)
            .map((row) => ({ id: String(row.id), name: row.name?.trim() || '—' }));
    }

    /**
     * The rows, null while they load, and none once a list that they need has failed: a departure would wait for ever for
     * what is only a warning. The page says that a list could not load.
     */
    function rowsOrGivenUp<T>(rows: readonly unknown[] | null, needed: PowerSyncCollectionKey[]): T[] | null {
        return liveQueryRows<T>(rows) ?? (needed.some((name) => failedLists.value.has(name)) ? [] : null);
    }

    /**
     * The one that left first comes first. Null until they are loaded, with their boats and guides. Those of a list that
     * could not load are left out.
     */
    const voyagesOnWater = computed((): OnWaterVoyage[] | null => {
        const voyages = rowsOrGivenUp<VoyageRow>(voyagesRaw.value, ['voyages', 'trips', 'products']);
        const boats = rowsOrGivenUp<AssignmentRow>(boatsRaw.value, ['voyage_boat', 'boats']);
        const guides = rowsOrGivenUp<AssignmentRow>(guidesRaw.value, ['voyage_guide', 'guides']);
        if (voyages === null || boats === null || guides === null) {
            return null;
        }
        return [...voyages]
            .sort((a, b) =>
                (toIsoOrNull(a.started_at) ?? '').localeCompare(toIsoOrNull(b.started_at) ?? ''),
            )
            .map((voyage) => ({
                id: voyage.id,
                tripId: voyage.trip_id,
                boats: assignedTo(voyage.id, boats),
                guides: assignedTo(voyage.id, guides),
                sinceLabel: sinceLabel(voyage),
                tripLabel: tripLabel(voyage),
            }));
    });

    /** What follows the name of a boat or a guide in a list, empty when it is ashore, or not known yet. */
    function onWaterMark(id: string, exceptVoyageId?: string): string {
        const voyage = voyagesOnWater.value?.find(
            ({ id: voyageId, boats, guides }) =>
                voyageId !== exceptVoyageId && [...boats, ...guides].some((row) => row.id === id),
        );
        return voyage === undefined ? '' : ` · ${voyage.sinceLabel}`;
    }

    return { voyagesOnWater, onWaterMark };
}
