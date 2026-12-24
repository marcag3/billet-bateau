import type { TripWithRelationsRow } from '../powersync/joined-queries';
import type { ControlPanelBookingTicketRow } from '../utilities/control-panel-manifest';
import { useBookingAdminCrud, type BookingTicketUpsertInput } from './useBookingAdminCrud';

export type WalkInBookingInput = {
    trip: TripWithRelationsRow;
    programId: string;
    ticketQuantities: Record<string, number>;
    contactName: string;
    contactEmail: string | null;
    contactPhone: string | null;
    country: string;
    customFieldMap: Record<string, string>;
};

export function useControlPanelWalkInBooking() {
    const crud = useBookingAdminCrud();

    async function addWalkInBooking(
        input: WalkInBookingInput,
    ): Promise<
        | {
              bookingId: string;
              tickets: ControlPanelBookingTicketRow[];
          }
        | undefined
    > {
        const result = await crud.addWalkInBooking({
            programId: input.programId,
            tripId: String(input.trip.id),
            ticketQuantities: input.ticketQuantities,
            contactName: input.contactName,
            contactEmail: input.contactEmail,
            contactPhone: input.contactPhone,
            country: input.country,
            customFieldMap: input.customFieldMap,
        });

        if (result == null) {
            return undefined;
        }

        return {
            bookingId: result.bookingId,
            tickets: result.ticketIds.map((id) => ({
                id,
                name: input.contactName.trim(),
                booking_id: result.bookingId,
                ticket_type_id: null,
            })),
        };
    }

    return {
        addWalkInBooking,
        cancelBooking: crud.cancelWalkInBooking,
        removeWalkInBookingTicket: crud.removeWalkInBookingTicket,
    };
}

export type { BookingTicketUpsertInput };
