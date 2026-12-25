import type { PowerSyncCollections } from './collection-factories';

export type ControlPanelQueryCollections = Pick<
    PowerSyncCollections,
    | 'trips'
    | 'products'
    | 'boat_types'
    | 'water_routes'
    | 'voyages'
    | 'passengers'
    | 'bookings'
    | 'booking_tickets'
    | 'voyage_boat'
    | 'voyage_guide'
    | 'check_ins'
>;
