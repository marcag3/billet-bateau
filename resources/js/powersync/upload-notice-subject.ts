import type { CommonPowerSyncDatabase, CrudEntry } from "@powersync/common";
import { appPowerSyncSchema } from "./app.powersync-schema";

type Row = Record<string, unknown>;

/** What a queued write is about, in the words of staff. Empty when unknown. */
export type UploadNoticeSubject = {
    name: string;
    booking_name: string;
    trip_name: string;
    departure_at: string;
    timezone: string;
    /** Contact details, date, notes: what is needed to enter a refused write again. */
    details: string;
};

function firstText(...values: unknown[]): string {
    for (const value of values) {
        if (typeof value === "string" && value.trim().length > 0) {
            return value.trim();
        }
    }

    return "";
}

async function findRow(
    db: CommonPowerSyncDatabase,
    table: string,
    id: unknown,
): Promise<Row> {
    if (
        typeof id !== "string" ||
        id.length === 0 ||
        !(table in appPowerSyncSchema.props)
    ) {
        return {};
    }

    return (
        (await db.getOptional<Row>(`SELECT * FROM "${table}" WHERE id = ?`, [
            id,
        ])) ?? {}
    );
}

/**
 * Reads the local rows, so it must run while the write is still in the queue.
 *
 * @param db
 * @param entry
 */
export async function describeUploadSubject(
    db: CommonPowerSyncDatabase,
    entry: CrudEntry,
): Promise<UploadNoticeSubject> {
    const type = entry.table;
    const row: Row = {
        ...entry.previousValues,
        ...(await findRow(db, type, entry.id)),
        ...entry.opData,
    };

    const voyage =
        type === "voyages" ? row : await findRow(db, "voyages", row.voyage_id);
    const booking =
        type === "bookings"
            ? row
            : await findRow(db, "bookings", row.booking_id);
    const trip =
        type === "trips"
            ? row
            : await findRow(db, "trips", voyage.trip_id ?? booking.trip_id);
    const product = await findRow(db, "products", trip.product_id);
    const waterRoute = await findRow(db, "water_routes", voyage.water_route_id);
    const templateDay = await findRow(db, "template_days", row.template_day_id);
    const assigned =
        type === "voyage_boat"
            ? await findRow(db, "boats", row.boat_id)
            : await findRow(db, "guides", row.guide_id);
    const program =
        type === "programs"
            ? row
            : await findRow(
                  db,
                  "programs",
                  row.program_id ??
                      voyage.program_id ??
                      booking.program_id ??
                      templateDay.program_id,
              );

    const bookingName = firstText(booking.contact_name);
    const name = firstText(
        row.name,
        row.title,
        assigned.name,
        bookingName,
        templateDay.name,
    );

    return {
        name,
        booking_name: bookingName === name ? "" : bookingName,
        trip_name: firstText(product.name, waterRoute.name),
        departure_at: firstText(
            voyage.scheduled_departure_at,
            trip.scheduled_departure_at,
        ),
        timezone: firstText(program.timezone),
        details: [
            row.contact_email,
            row.contact_phone,
            row.email,
            row.service_date,
            row.departure_time,
            row.notes,
        ]
            .map((value) => firstText(value))
            .filter((value) => value.length > 0)
            .join(" · "),
    };
}
