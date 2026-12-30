import type { MaybeRefOrGetter } from 'vue';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { rowsOrGivenUp } from '../powersync/given-up-lists';
import { liveQueryRows } from '../powersync/live-query-casts';
import type { BoatTypeOutput } from '../powersync/boat-types.collection';
import type { ProductOutput } from '../powersync/products.collection';
import type { WaterRouteOutput } from '../powersync/water-routes.collection';
import { useProgramBoatTypes } from './useProgramBoatTypes';
import { useProgramProducts } from './useProgramProducts';
import { useProgramWaterRoutes } from './useProgramWaterRoutes';

type TripShape = {
    capacity?: number | null;
    boat_type_id?: string | null;
    water_route_id?: string | null;
};

/** The products of a program, with what each one gives to its trips: capacity, boat type and route. */
export function useProgramProductDetails(programId: MaybeRefOrGetter<string>) {
    const { t } = useI18n();
    const { data: productRows } = useProgramProducts(programId);
    const { data: boatTypeRows } = useProgramBoatTypes(programId);
    const { data: waterRouteRows } = useProgramWaterRoutes(programId);

    const boatTypes = computed(() => rowsOrGivenUp<BoatTypeOutput>(boatTypeRows.value, ['boat_types']));
    const waterRoutes = computed(() => rowsOrGivenUp<WaterRouteOutput>(waterRouteRows.value, ['water_routes']));

    /** Null until they are loaded, with their boat types and routes. One of these that could not load is left out. */
    const products = computed(() =>
        boatTypes.value === null || waterRoutes.value === null ? null : liveQueryRows<ProductOutput>(productRows.value),
    );

    /** Also undefined until the products are loaded. */
    function waterRoute(shape: TripShape): WaterRouteOutput | undefined {
        return waterRoutes.value?.find(({ id }) => id === shape.water_route_id);
    }

    /** « 8 places · Rabaska · Boucle » */
    function shapeDetails(shape: TripShape): string {
        const boatType = boatTypes.value?.find(({ id }) => id === shape.boat_type_id);

        return [
            shape.capacity == null ? '' : t('seats.capacity', { cap: shape.capacity }),
            boatType?.name,
            waterRoute(shape)?.name,
        ]
            .filter((part) => part != null && part.trim() !== '')
            .join(' · ');
    }

    return { products, waterRoute, shapeDetails };
}
