import { translate } from "../utilities/i18n";
import { UserFacingError } from "../utilities/user-facing-error";
import type { PowerSyncCollections } from "./collection-factories";
import { readyCollection, writeLocally, type SavedChange } from "./local-writes";

interface DeletionRule {
    users: keyof PowerSyncCollections;
    column: string;
    /** The key of a sentence, also for a refused deletion. */
    reason: string;
    /** The key of a few words for the rows of a list, where the sentence would repeat. */
    caption?: string;
}

/**
 * What the server refuses to delete, and why: a row that another one still uses. Cancelled bookings and released seats
 * count too. The appliers of `app/Actions/PowerSync` have the last word: another device may have added a row since.
 */
export const DELETION_RULES = {
    trips: { users: "bookings", column: "trip_id", reason: "tripsList.deleteBlocked" },
    products: { users: "trips", column: "product_id", reason: "productsList.deleteBlocked", caption: "productsList.inUse" },
    ticket_types: {
        users: "booking_tickets",
        column: "ticket_type_id",
        reason: "ticketTypesList.deleteBlocked",
        caption: "ticketTypesList.inUse",
    },
    water_routes: { users: "voyages", column: "water_route_id", reason: "waterRoutesList.deleteBlocked" },
} as const satisfies { [K in keyof PowerSyncCollections]?: DeletionRule };

export type BlockableTable = keyof typeof DELETION_RULES;

/**
 * Why this row cannot be deleted: the key of the text that tells staff. Null when nothing uses it.
 *
 * @param usedIds The ids that the rows of `users` have in `column`, all of them loaded.
 */
export function deletionBlock(table: BlockableTable, id: string, usedIds: ReadonlySet<unknown>): string | null {
    return usedIds.has(id) ? DELETION_RULES[table].reason : null;
}

/** The key of what a list says of a row that cannot be deleted. */
export function deletionCaption(table: BlockableTable): string {
    const { caption, reason }: DeletionRule = DELETION_RULES[table];
    return caption ?? reason;
}

/** Reads the rows of now. Load them before. */
export function currentDeletionBlock(table: BlockableTable, id: string): string | null {
    const { users, column } = DELETION_RULES[table];
    const rows = readyCollection(users).toArray as unknown as Record<string, unknown>[];

    return deletionBlock(table, id, new Set(rows.map((row) => row[column])));
}

/**
 * Deletes a row that nothing uses. A row may have come since staff opened the question, so it asks again: a refusal of
 * the server would come after its trips left the calendar.
 *
 * It throws the reason, in the language of staff.
 */
export async function deleteUnused(table: BlockableTable, id: string): Promise<SavedChange> {
    await readyCollection(DELETION_RULES[table].users).toArrayWhenReady();
    const block = currentDeletionBlock(table, id);
    if (block !== null) {
        throw new UserFacingError(translate(block));
    }

    return writeLocally(table, (collection) => collection.delete(id));
}
