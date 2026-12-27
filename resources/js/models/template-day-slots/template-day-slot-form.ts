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

/** The translation keys of what is wrong, by field. The server refuses most of it, and drops the write. */
export function ticketSetupErrors(
    form: TicketSetupFormState,
): Partial<Record<"allowedTicketTypeIds" | "minPerBooking" | "maxPerBooking", string>> {
    if (form.ticketPolicy !== "custom") {
        return {};
    }
    const min = form.minPerBooking ?? 1;
    const max = form.maxPerBooking;
    const isCount = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 1;

    return {
        ...(form.allowedTicketTypeIds.length === 0
            ? { allowedTicketTypeIds: "templateDaysList.allowedTicketTypesRequired" }
            : {}),
        ...(!isCount(min) ? { minPerBooking: "common.wholeNumberFromOne" } : {}),
        ...(max !== null && !isCount(max)
            ? { maxPerBooking: "common.wholeNumberFromOne" }
            : isCount(max) && isCount(min) && max < min
              ? { maxPerBooking: "templateDaysList.maxGteMin" }
              : {}),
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
