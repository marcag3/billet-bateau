import { ulid } from "ulid";
import type { ProductOutput } from "../../powersync/products.collection";
import { writeLocally, type SavedChange } from "../../powersync/local-writes";

/** What a slot keeps of its product. */
type SlotProduct = Pick<ProductOutput, "id" | "capacity" | "boat_type_id" | "water_route_id">;

export interface CreateTemplateDaySlotParams {
    templateDayId: string;
    sortOrder: number;
    departureTime: string;
    product: SlotProduct;
    ticketSetup: string | null;
    internalNotes: string | null;
}

/**
 * The product decides of the trips. The other columns are a copy from when it was chosen: devices that still
 * run an older app read them, and they describe the slot once its product is deleted.
 */
export function productColumns(product: SlotProduct) {
    return {
        product_id: product.id,
        capacity: product.capacity,
        boat_type_id: product.boat_type_id,
        water_route_id: product.water_route_id,
    };
}

/**
 * Insert a new template day slot row into the local PowerSync collection.
 */
export async function createTemplateDaySlotRow(
    params: CreateTemplateDaySlotParams,
): Promise<SavedChange> {
    return writeLocally("template_day_slots", (templateDaySlots) =>
        templateDaySlots.insert({
            id: ulid(),
            template_day_id: params.templateDayId,
            sort_order: params.sortOrder,
            departure_time: params.departureTime,
            ...productColumns(params.product),
            ticket_setup: params.ticketSetup,
            internal_notes: params.internalNotes,
        }),
    );
}

/**
 * Delete a template day slot row.
 */
export async function deleteTemplateDaySlotRow(id: string): Promise<SavedChange> {
    return writeLocally("template_day_slots", (templateDaySlots) => templateDaySlots.delete(id));
}
