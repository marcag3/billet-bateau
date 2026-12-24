<?php

namespace App\PowerSync;

/**
 * Wire values for PowerSync upload `crud[].type` (TanStack / client batch keys).
 */
enum PowerSyncCrudType: string
{
    case Programs = 'programs';

    case Products = 'products';

    case Boats = 'boats';

    case BoatTypes = 'boat_types';

    case Trips = 'trips';

    case WaterRoutes = 'water_routes';

    case TemplateDays = 'template_days';

    case TemplateDaySlots = 'template_day_slots';

    case TemplateDayDates = 'template_day_dates';

    case TicketTypes = 'ticket_types';

    case Bookings = 'bookings';

    case BookingTickets = 'booking_tickets';

    case Voyages = 'voyages';

    case Passengers = 'passengers';

    case VoyageBoat = 'voyage_boat';

    case VoyageGuide = 'voyage_guide';

    case Guides = 'guides';

    case CheckIns = 'check_ins';

    /**
     * Tables whose deleted rows take their rows of this table with them.
     *
     * @return list<self>
     */
    public function cascadeParents(): array
    {
        return match ($this) {
            self::Programs => [],
            self::Passengers, self::CheckIns, self::VoyageBoat, self::VoyageGuide => [self::Voyages, self::Programs],
            self::TemplateDaySlots, self::TemplateDayDates => [self::TemplateDays, self::Programs],
            default => [self::Programs],
        };
    }
}
