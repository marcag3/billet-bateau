import { createProgramsCollection } from "./programs.collection";
import { createProgramUserCollection } from "./program-user.collection";
import { createBoatTypesCollection } from "./boat-types.collection";
import { createBoatsCollection } from "./boats.collection";
import { createProductsCollection } from "./products.collection";
import { createTripsCollection } from "./trips.collection";
import { createTicketTypesCollection } from "./ticket-types.collection";
import { createBookingsCollection } from "./bookings.collection";
import { createBookingTicketsCollection } from "./booking-tickets.collection";
import { createWaterRoutesCollection } from "./water-routes.collection";
import { createTemplateDaysCollection } from "./template-days.collection";
import { createTemplateDaySlotsCollection } from "./template-day-slots.collection";
import { createTemplateDayDatesCollection } from "./template-day-dates.collection";
import { createGuidesCollection } from "./guides.collection";
import { createVoyagesCollection } from "./voyages.collection";
import { createPassengersCollection } from "./passengers.collection";
import { createCheckInsCollection } from "./check-ins.collection";
import { createVoyageBoatCollection } from "./voyage-boat.collection";
import { createVoyageGuideCollection } from "./voyage-guide.collection";

/** Every collection of the app: the rest of the code takes its names and types from this list. */
export const collectionFactories = {
    programs: createProgramsCollection,
    program_user: createProgramUserCollection,
    boat_types: createBoatTypesCollection,
    boats: createBoatsCollection,
    products: createProductsCollection,
    trips: createTripsCollection,
    ticket_types: createTicketTypesCollection,
    bookings: createBookingsCollection,
    booking_tickets: createBookingTicketsCollection,
    water_routes: createWaterRoutesCollection,
    template_days: createTemplateDaysCollection,
    template_day_slots: createTemplateDaySlotsCollection,
    template_day_dates: createTemplateDayDatesCollection,
    guides: createGuidesCollection,
    voyages: createVoyagesCollection,
    passengers: createPassengersCollection,
    check_ins: createCheckInsCollection,
    voyage_boat: createVoyageBoatCollection,
    voyage_guide: createVoyageGuideCollection,
};

export type PowerSyncCollectionKey = keyof typeof collectionFactories;

export type PowerSyncCollections = {
    [K in PowerSyncCollectionKey]: ReturnType<(typeof collectionFactories)[K]>;
};

export const collectionKeys = Object.keys(collectionFactories) as PowerSyncCollectionKey[];
