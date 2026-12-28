import { ulid } from "ulid";
import {
    isoToProgramDateAndTime,
    programWallClockToIso,
    toIsoOrNull,
} from "../utilities/program-timezone-datetime";
import { slotProduct, slotTimeHm } from "../utilities/template-day-slot";
import { currentDeletionBlock } from "./deletions";
import { readyCollection, writeLocally } from "./local-writes";
import type { TemplateDaySlotOutput } from "./template-day-slots.collection";

/** A day of a program. Fix it at the click: staff may open another program before the last write. */
export interface ProgramDay {
    programId: string;
    timezone: string;
    /** `YYYY-MM-DD` in this timezone. */
    date: string;
}

/** All empty for a template day without a slot. */
export interface AppliedTemplateDay {
    createdCount: number;
    /** Of the trips created, as in `SavedChange`. */
    actionIds: number[];
    /** No product was chosen, or it is deleted. */
    withoutProduct: TemplateDaySlotOutput[];
    /** The device refused the trip. */
    notSaved: TemplateDaySlotOutput[];
}

/**
 * Creates a trip on this day for each slot of a template day. A slot that fails does not stop the next ones.
 * Rejects, without a trip, when the data is not ready.
 */
export async function applyTemplateDay(templateDayId: string, day: ProgramDay): Promise<AppliedTemplateDay> {
    readyCollection("trips");
    const [allSlots, allProducts] = await Promise.all([
        readyCollection("template_day_slots").toArrayWhenReady(),
        readyCollection("products").toArrayWhenReady(),
    ]);
    const products = allProducts.filter((product) => product.program_id === day.programId);
    const slots = allSlots
        .filter((slot) => slot.template_day_id === templateDayId)
        .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0));

    const result: AppliedTemplateDay = { createdCount: 0, actionIds: [], withoutProduct: [], notSaved: [] };
    for (const slot of slots) {
        const product = slotProduct(slot, products);
        if (product === undefined) {
            result.withoutProduct.push(slot);
            continue;
        }
        try {
            // eslint-disable-next-line writes/one-per-action -- Each trip is an action of its own: one that is refused leaves the others
            const { actionIds } = await writeLocally("trips", (trips) =>
                trips.insert({
                    id: ulid(),
                    program_id: day.programId,
                    product_id: product.id,
                    scheduled_departure_at: programWallClockToIso(
                        day.date,
                        slotTimeHm(slot.departure_time),
                        day.timezone,
                    ),
                    ticket_setup: slot.ticket_setup,
                }),
            );
            result.createdCount += 1;
            result.actionIds.push(...actionIds);
        } catch {
            result.notSaved.push(slot);
        }
    }

    return result;
}

/**
 * Deletes these trips of the day, without those booked, moved or deleted since staff saw them. A trip that fails
 * does not stop the next ones. Rejects, without a deletion, when the data is not ready.
 */
export async function clearDay(
    tripIds: readonly string[],
    day: ProgramDay,
): Promise<{ deletedCount: number; failedCount: number; actionIds: number[] }> {
    const trips = readyCollection("trips");
    await Promise.all([trips.toArrayWhenReady(), readyCollection("bookings").toArrayWhenReady()]);

    const isStillClearable = (id: string): boolean => {
        const departureAt = toIsoOrNull(trips.get(id)?.scheduled_departure_at) ?? "";
        return (
            isoToProgramDateAndTime(departureAt, day.timezone).date === day.date &&
            currentDeletionBlock("trips", id) === null
        );
    };

    const result = { deletedCount: 0, failedCount: 0, actionIds: [] as number[] };
    // Asked before each one: a booking may arrive while the others are deleted.
    for (const id of tripIds) {
        if (!isStillClearable(id)) {
            continue;
        }
        try {
            // eslint-disable-next-line writes/one-per-action -- Each deletion is an action of its own: one that is refused leaves the others
            const { actionIds } = await writeLocally("trips", (collection) => collection.delete(id));
            result.deletedCount += 1;
            result.actionIds.push(...actionIds);
        } catch {
            result.failedCount += 1;
        }
    }

    return result;
}
