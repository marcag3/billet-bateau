/**
 * TanStack DB joined live query collections.
 *
 * These derived collections define relations between entities,
 * eliminating the need for .find() lookups in Vue components.
 *
 * Relations defined:
 *   boats  ->  boat_types   (boats.boat_type_id  -> boat_types.id)
 *   trips  ->  products     (trips.product_id -> products.id)
 *   products -> boat_types  (products.boat_type_id -> boat_types.id)
 *   products -> water_routes (products.water_route_id -> water_routes.id)
 */

import { eq, type Collection, type InitialQueryBuilder } from "@tanstack/db";
import { queryRef } from "./live-query-casts";

/* eslint-disable @typescript-eslint/no-explicit-any -- TanStack Collection generics */

// ---------------------------------------------------------------------------
// Boats + BoatType join
// ---------------------------------------------------------------------------

/**
 * Build a query fragment that joins boats -> boat_types.
 * Use inside useLiveQuery or createLiveQueryCollection.
 *
 * @example
 * ```ts
 * const { data: boats } = useLiveQuery((qb) => {
 *   const col = boatsCollection.value
 *   const btCol = boatTypesCollection.value
 *   if (!col || !btCol || pid.length === 0) return undefined
 *   return joinBoatsWithBoatTypes(qb, col, btCol)
 *     .where(({ b }) => b.program_id, "=", pid)
 *     .orderBy(({ b }) => b.id, "desc")
 * })
 * ```
 */
export function joinBoatsWithBoatTypes<
    B extends Collection<any, string | number>,
    BT extends Collection<any, string | number>,
>(qb: InitialQueryBuilder, boatsCollection: B, boatTypesCollection: BT) {
    return qb
        .from({ b: boatsCollection })
        .leftJoin({ bt: boatTypesCollection }, ({ b, bt }) =>
            eq(queryRef(b).boat_type_id, queryRef(bt).id),
        )
        .select(({ b, bt }) => ({
            id: queryRef(b).id,
            boat_type_id: queryRef(b).boat_type_id,
            program_id: queryRef(b).program_id,
            name: queryRef(b).name,
            capacity: queryRef(b).capacity,
            notes: queryRef(b).notes,
            retired_at: queryRef(b).retired_at,
            boatTypeName: queryRef(bt).name,
            boatTypeBannerObjectKey: queryRef(bt).banner_object_key,
        }));
}

// ---------------------------------------------------------------------------
// Trips + Product + BoatType + WaterRoute join
// ---------------------------------------------------------------------------

export interface TripWithRelationsRow {
    id: string;
    program_id: string | null;
    product_id: string | null;
    product_name: string | null;
    scheduled_departure_at: string | null;
    /** JSON: see `parseTripTicketConstraints()` */
    ticket_setup: string | null;
    boat_type_id: string | null;
    water_route_id: string | null;
    capacity: number | null;
    /** Resolved boat type name */
    boatTypeName: string | null;
    /** Resolved water route name */
    waterRouteName: string | null;
    /** Total shown to the public, in minutes (null if no route join) */
    waterRouteDurationMinutes: number | null;
    /** Part of that total before the boat leaves */
    waterRoutePreparationMinutes: number | null;
    /** Product banner storage key (null if none) */
    productBannerObjectKey: string | null;
}

/** Joins trips -> products -> boat_types / water_routes. */
export function joinTripsWithRelationsFrom<
    T extends Collection<any, string | number>,
    P extends Collection<any, string | number>,
    BT extends Collection<any, string | number>,
    WR extends Collection<any, string | number>,
>(
    qb: InitialQueryBuilder,
    tripsCollection: T,
    productsCollection: P,
    boatTypesCollection: BT,
    waterRoutesCollection: WR,
) {
    return qb
        .from({ trip: tripsCollection })
        .innerJoin({ product: productsCollection }, ({ trip, product }) =>
            eq(queryRef(trip).product_id, queryRef(product).id),
        )
        .leftJoin({ boatType: boatTypesCollection }, ({ product, boatType }) =>
            eq(queryRef(product).boat_type_id, queryRef(boatType).id),
        )
        .leftJoin({ waterRoute: waterRoutesCollection }, ({ product, waterRoute }) =>
            eq(queryRef(product).water_route_id, queryRef(waterRoute).id),
        );
}
