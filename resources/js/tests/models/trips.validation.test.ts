import { describe, expect, it } from "vitest";
import { createEmptyTicketSetup } from "../../models/template-day-slots/template-day-slot-form";
import { buildTripUpsertZodSchemaForTests } from "../../models/trips/trips.validation";

describe("Trip upsert zod schema", () => {
    const t = (key: string) => key;
    const schema = buildTripUpsertZodSchemaForTests(t);
    const ticketSetup = createEmptyTicketSetup();

    it("accepts valid departure date, time, and product", () => {
        const r = schema.safeParse({
            scheduledDepartureDate: "2026-05-10",
            scheduledDepartureTime: "14:30",
            productId: "01HZY7R5TS4QXF58T1TEF0C8WX",
            ticketSetup,
        });
        expect(r.success).toBe(true);
    });

    it("names the missing product with our own sentence", () => {
        const { error } = schema.safeParse({
            scheduledDepartureDate: "2026-05-10",
            scheduledDepartureTime: "14:30",
            productId: null,
            ticketSetup,
        });

        expect(error?.issues.map(({ message }) => message)).toEqual(["tripsList.productRequired"]);
    });

    it("rejects empty departure time", () => {
        const r = schema.safeParse({
            scheduledDepartureDate: "2026-05-10",
            scheduledDepartureTime: "",
            productId: "01HZY7R5TS4QXF58T1TEF0C8WX",
            ticketSetup,
        });
        expect(r.success).toBe(false);
    });

    it("rejects invalid departure time format", () => {
        const r = schema.safeParse({
            scheduledDepartureDate: "2026-05-10",
            scheduledDepartureTime: "9:30",
            productId: "01HZY7R5TS4QXF58T1TEF0C8WX",
            ticketSetup,
        });
        expect(r.success).toBe(false);
    });

    it.each([
        { problem: "no ticket type", change: { allowedTicketTypeIds: [] }, field: "allowedTicketTypeIds" },
        { problem: "a minimum of 0", change: { minPerBooking: 0 }, field: "minPerBooking" },
        { problem: "a fraction", change: { maxPerBooking: 2.5 }, field: "maxPerBooking" },
        { problem: "a maximum below the minimum", change: { minPerBooking: 3, maxPerBooking: 2 }, field: "maxPerBooking" },
        { problem: "a maximum of 0", change: { minPerBooking: null, maxPerBooking: 0 }, field: "maxPerBooking" },
    ])("rejects custom constraints with $problem, not the defaults", ({ change, field }) => {
        const parse = (ticketPolicy: "custom" | "defaults") =>
            schema.safeParse({
                scheduledDepartureDate: "2026-05-10",
                scheduledDepartureTime: "14:30",
                productId: "01HZY7R5TS4QXF58T1TEF0C8WX",
                ticketSetup: { ...ticketSetup, allowedTicketTypeIds: ["adult"], ...change, ticketPolicy },
            });

        expect(parse("custom").error?.issues.map(({ path }) => path)).toEqual([["ticketSetup", field]]);
        expect(parse("defaults").success).toBe(true);
    });
});
