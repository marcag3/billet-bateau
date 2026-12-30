import { translate } from "../utilities/i18n";
import { UserFacingError } from "../utilities/user-facing-error";
import type { PowerSyncCollections } from "./collection-factories";
import { readyCollection, writeLocally, type SavedChange } from "./local-writes";

export interface DeletionRule {
    users: keyof PowerSyncCollections;
    column: string;
    /** The key of a sentence, also for a refused deletion. */
    reason: string;
    /** The key of a few words for the rows of a list, where the sentence would repeat. */
    caption?: string;
}

/**
 * What the server refuses to delete, and why: a row that another one still uses. Cancelled bookings, released seats and
 * retired boats count too. Of several reasons, staff read the first one. The appliers of `app/Actions/PowerSync` have
 * the last word: another device may have added a row since.
 */
export const DELETION_RULES = {
    trips: [{ users: "bookings", column: "trip_id", reason: "tripsList.deleteBlocked" }],
    products: [
        { users: "trips", column: "product_id", reason: "productsList.deleteBlocked", caption: "productsList.inUse" },
        {
            users: "template_day_slots",
            column: "product_id",
            reason: "productsList.deleteBlockedByTemplateDay",
            caption: "productsList.inUseByTemplateDay",
        },
    ],
    ticket_types: [
        {
            users: "booking_tickets",
            column: "ticket_type_id",
            reason: "ticketTypesList.deleteBlocked",
            caption: "ticketTypesList.inUse",
        },
        {
            users: "ticket_types",
            column: "depends_on_ticket_type_id",
            reason: "ticketTypesList.deleteBlockedByTicketType",
            caption: "ticketTypesList.inUseByTicketType",
        },
    ],
    water_routes: [
        { users: "voyages", column: "water_route_id", reason: "waterRoutesList.deleteBlocked" },
        { users: "products", column: "water_route_id", reason: "waterRoutesList.deleteBlockedByProduct" },
    ],
    boat_types: [
        { users: "boats", column: "boat_type_id", reason: "boatTypesList.deleteBlocked" },
        { users: "products", column: "boat_type_id", reason: "boatTypesList.deleteBlockedByProduct" },
    ],
} as const satisfies { [K in keyof PowerSyncCollections]?: readonly DeletionRule[] };

export type BlockableTable = keyof typeof DELETION_RULES;

/**
 * The rule that forbids to delete this row, null when nothing uses it, and undefined while nobody knows.
 *
 * @param usedIds For each rule of the table, the ids that its rows have in `column`. Null while they load.
 */
export function deletionRule(
    table: BlockableTable,
    id: string,
    usedIds: readonly (ReadonlySet<unknown> | null)[],
): DeletionRule | null | undefined {
    const rules: readonly DeletionRule[] = DELETION_RULES[table];
    const rule = rules.find((_, index) => usedIds[index]?.has(id));

    return rule ?? (usedIds.includes(null) ? undefined : null);
}

/** Why this row cannot be deleted: the key of the text that tells staff. Reads the rows of now: load them before. */
export function currentDeletionBlock(table: BlockableTable, id: string): string | null {
    const usedIds = DELETION_RULES[table].map(({ users, column }) => {
        const rows = readyCollection(users).toArray as unknown as Record<string, unknown>[];

        return new Set(rows.map((row) => row[column]));
    });

    return deletionRule(table, id, usedIds)?.reason ?? null;
}

/**
 * Deletes a row that nothing uses. A row may have come since staff opened the question, so it asks again: a refusal of
 * the server would come after its trips left the calendar.
 *
 * It throws the reason, in the language of staff.
 */
export async function deleteUnused(table: BlockableTable, id: string): Promise<SavedChange> {
    await Promise.all(DELETION_RULES[table].map(({ users }) => readyCollection(users).toArrayWhenReady()));
    const block = currentDeletionBlock(table, id);
    if (block !== null) {
        throw new UserFacingError(translate(block));
    }

    return writeLocally(table, (collection) => collection.delete(id));
}
