import { inAnyOrder } from "../../utilities/in-any-order";
import { parseWholeNumber, WHOLE_NUMBER_MAX } from "../../validation/zod-fields";

/** The `ticket_setup` column that template day slots and trips share, as their forms edit it. */
export interface TicketSetupFormState {
    ticketPolicy: "defaults" | "custom";
    allowedTicketTypeIds: string[];
    /** A text while it is not a whole number, as `AppWholeNumberField` gives it. */
    minPerBooking: number | string | null;
    maxPerBooking: number | string | null;
    constraintNotes: string;
}

interface SavedTicketSetup extends TicketSetupFormState {
    minPerBooking: number | null;
    maxPerBooking: number | null;
}

/** Same limit as the server. */
export const INTERNAL_NOTES_MAX_LENGTH = 2000;

export interface SlotFormState extends TicketSetupFormState {
    departureTime: string;
    productId: string | null;
    internalNotes: string;
}

export function createEmptyTicketSetup(): SavedTicketSetup {
    return {
        ticketPolicy: "defaults",
        allowedTicketTypeIds: [],
        minPerBooking: 1,
        maxPerBooking: null,
        constraintNotes: "",
    };
}

export function createEmptySlotForm(): SlotFormState {
    return {
        departureTime: "",
        productId: null,
        ...createEmptyTicketSetup(),
        internalNotes: "",
    };
}

export function parseTicketSetup(
    raw: string | null | undefined,
): SavedTicketSetup {
    if (raw == null) {
        return createEmptyTicketSetup();
    }
    try {
        const parsed = JSON.parse(raw) as {
            policy?: "defaults" | "custom";
            allowed_ticket_type_ids?: string[];
            min_per_booking?: number | null;
            max_per_booking?: number | null;
            notes?: string;
        };
        if (parsed.policy === "custom") {
            return {
                ticketPolicy: "custom",
                allowedTicketTypeIds: parsed.allowed_ticket_type_ids ?? [],
                minPerBooking: parsed.min_per_booking ?? 1,
                maxPerBooking: parsed.max_per_booking ?? null,
                constraintNotes: parsed.notes ?? "",
            };
        }
    } catch {
        // ignore parse errors, fall back to defaults
    }
    return createEmptyTicketSetup();
}

/**
 * What is wrong, by field. The server refuses most of it, and drops the write.
 *
 * @param saved What the slot or the trip already has. Its limits are accepted as they are: they may be older than
 * `WHOLE_NUMBER_MAX`.
 */
export function ticketSetupErrors(
    form: TicketSetupFormState,
    t: (key: string, named?: Record<string, unknown>) => string,
    saved?: TicketSetupFormState | null,
): Partial<Record<"allowedTicketTypeIds" | "minPerBooking" | "maxPerBooking", string>> {
    if (form.ticketPolicy !== "custom") {
        return {};
    }
    const min = parseWholeNumber(form.minPerBooking) ?? 1;
    const max = parseWholeNumber(form.maxPerBooking);
    const problem = (count: number, savedCount: number | string | null | undefined): string | undefined => {
        if (!(count >= 1)) {
            return t("common.wholeNumberFromOne");
        }
        return count > WHOLE_NUMBER_MAX && count !== savedCount
            ? t("common.tooLarge", { max: WHOLE_NUMBER_MAX })
            : undefined;
    };
    const minProblem = problem(min, saved?.minPerBooking);
    const maxProblem =
        max === null
            ? undefined
            : (problem(max, saved?.maxPerBooking) ??
              (minProblem === undefined && max < min ? t("templateDaysList.maxGteMin") : undefined));

    return {
        ...(form.allowedTicketTypeIds.length === 0
            ? { allowedTicketTypeIds: t("templateDaysList.allowedTicketTypesRequired") }
            : {}),
        ...(minProblem === undefined ? {} : { minPerBooking: minProblem }),
        ...(maxProblem === undefined ? {} : { maxPerBooking: maxProblem }),
    };
}

export function serializeTicketSetup(form: TicketSetupFormState): string | null {
    if (form.ticketPolicy !== "custom") {
        return null;
    }
    return JSON.stringify({
        policy: "custom",
        allowed_ticket_type_ids: form.allowedTicketTypeIds,
        min_per_booking: form.minPerBooking ?? 1,
        max_per_booking: form.maxPerBooking ?? null,
        notes: form.constraintNotes.length > 0 ? form.constraintNotes : null,
    });
}

/** To compare two setups: the same one gives the same text. */
export function comparableTicketSetup(form: TicketSetupFormState): string | null {
    return serializeTicketSetup({ ...form, allowedTicketTypeIds: inAnyOrder(form.allowedTicketTypeIds) });
}
