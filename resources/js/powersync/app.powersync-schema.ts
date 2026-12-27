import { column, Schema, Table } from '@powersync/web';

/**
 * Old values kept with each queued write. They name what a refused deletion was about, since its row
 * is already gone from the device. The connector only sends the time of an undone or corrected departure or arrival.
 */
function keepPrevious(...columns: string[]) {
    return { trackPrevious: { columns } };
}

/** The write may also hold what the server must know and no column says: the connector adds it to the data it sends. */
const WITH_METADATA = { trackMetadata: true };

const programsTable = new Table({
    id: column.text,
    name: column.text,
    description: column.text,
    theme_color: column.text,
    is_active: column.integer,
    slug: column.text,
    booking_questions: column.text,
    email_signature: column.text,
    start_date: column.text,
    end_date: column.text,
    line_1: column.text,
    line_2: column.text,
    city: column.text,
    postal_code: column.text,
    country: column.text,
    timezone: column.text,
    banner_object_key: column.text,
    banner_mime_type: column.text,
    banner_size_bytes: column.integer,
    banner_etag: column.text,
    banner_uploaded_at: column.text,
}, keepPrevious('name', 'timezone'));

const programUserTable = new Table({
    id: column.text,
    program_id: column.text,
    user_id: column.text,
    role: column.text,
});

const boatTypesTable = new Table({
    id: column.text,
    program_id: column.text,
    name: column.text,
    banner_object_key: column.text,
    banner_mime_type: column.text,
    banner_size_bytes: column.integer,
    banner_etag: column.text,
    banner_uploaded_at: column.text,
}, keepPrevious('program_id', 'name'));

const boatsTable = new Table({
    id: column.text,
    boat_type_id: column.text,
    program_id: column.text,
    name: column.text,
    capacity: column.integer,
    notes: column.text,
}, keepPrevious('program_id', 'name'));

const productsTable = new Table({
    id: column.text,
    program_id: column.text,
    boat_type_id: column.text,
    water_route_id: column.text,
    capacity: column.integer,
    name: column.text,
    description: column.text,
    banner_object_key: column.text,
    banner_mime_type: column.text,
    banner_size_bytes: column.integer,
    banner_etag: column.text,
    banner_uploaded_at: column.text,
}, keepPrevious('program_id', 'name'));

const tripsTable = new Table({
    id: column.text,
    program_id: column.text,
    product_id: column.text,
    scheduled_departure_at: column.text,
    ticket_setup: column.text,
}, { ...keepPrevious('program_id', 'product_id', 'scheduled_departure_at'), ...WITH_METADATA });

const ticketTypesTable = new Table({
    id: column.text,
    program_id: column.text,
    title: column.text,
    price_cents: column.integer,
    is_pay_what_you_can: column.integer,
    min_per_purchase: column.integer,
    max_per_purchase: column.integer,
    depends_on_ticket_type_id: column.text,
    max_per_reference_ticket: column.integer,
}, keepPrevious('program_id', 'title'));

const bookingTicketsTable = new Table({
    id: column.text,
    booking_id: column.text,
    ticket_type_id: column.text,
    name: column.text,
    email: column.text,
    country: column.text,
    custom_fields: column.text,
    waiver_confirmation_id: column.text,
    released_at: column.text,
}, keepPrevious('booking_id', 'name', 'email'));

const bookingsTable = new Table({
    id: column.text,
    program_id: column.text,
    trip_id: column.text,
    contact_name: column.text,
    contact_email: column.text,
    contact_phone: column.text,
    deleted_at: column.text,
    cancelled_by: column.text,
    cancelled_by_voyage_id: column.text,
    attendance_confirmed_at: column.text,
    confirmation_expires_at: column.text,
}, { ...keepPrevious('program_id', 'trip_id', 'contact_name', 'contact_email', 'contact_phone'), ...WITH_METADATA });

const waterRoutesTable = new Table({
    id: column.text,
    program_id: column.text,
    name: column.text,
    trace: column.text,
    duration_minutes: column.integer,
    preparation_minutes: column.integer,
}, keepPrevious('program_id', 'name'));

const templateDaysTable = new Table({
    id: column.text,
    program_id: column.text,
    name: column.text,
}, keepPrevious('program_id', 'name'));

const templateDaySlotsTable = new Table({
    id: column.text,
    template_day_id: column.text,
    product_id: column.text,
    sort_order: column.integer,
    departure_time: column.text,
    capacity: column.integer,
    boat_type_id: column.text,
    water_route_id: column.text,
    internal_notes: column.text,
    ticket_setup: column.text,
}, keepPrevious('template_day_id', 'departure_time'));

const templateDayDatesTable = new Table({
    id: column.text,
    program_id: column.text,
    template_day_id: column.text,
    service_date: column.text,
}, keepPrevious('program_id', 'template_day_id', 'service_date'));

const guidesTable = new Table({
    id: column.text,
    program_id: column.text,
    name: column.text,
    staff_user_id: column.text,
}, keepPrevious('program_id', 'name'));

const voyagesTable = new Table({
    id: column.text,
    program_id: column.text,
    user_id: column.text,
    trip_id: column.text,
    water_route_id: column.text,
    scheduled_departure_at: column.text,
    started_at: column.text,
    arrived_at: column.text,
    status: column.text,
    cancelled_from_status: column.text,
    cancellation_reason: column.text,
}, {
    ...keepPrevious('program_id', 'trip_id', 'water_route_id', 'scheduled_departure_at', 'started_at', 'arrived_at'),
    ...WITH_METADATA,
});

const passengersTable = new Table({
    id: column.text,
    voyage_id: column.text,
    name: column.text,
    booking_id: column.text,
    booking_ticket_id: column.text,
    check_in_id: column.text,
    notes: column.text,
}, keepPrevious('voyage_id', 'name', 'booking_id', 'notes'));

const checkInsTable = new Table({
    id: column.text,
    booking_id: column.text,
    voyage_id: column.text,
    notes: column.text,
}, keepPrevious('booking_id', 'voyage_id', 'notes'));

const voyageBoatTable = new Table({
    id: column.text,
    voyage_id: column.text,
    boat_id: column.text,
}, keepPrevious('voyage_id', 'boat_id'));

const voyageGuideTable = new Table({
    id: column.text,
    voyage_id: column.text,
    guide_id: column.text,
}, keepPrevious('voyage_id', 'guide_id'));

/**
 * What staff must know about the writes they sent, until they dismiss it. Never leaves the device, and
 * goes with the other local data on logout. `outcome` is `rejected` for now: a write that is applied
 * with a warning can use the same rows.
 */
const uploadNoticesTable = new Table({
    outcome: column.text,
    entity_type: column.text,
    op: column.text,
    name: column.text,
    booking_name: column.text,
    trip_name: column.text,
    departure_at: column.text,
    timezone: column.text,
    details: column.text,
    reasons: column.text,
    recorded_at: column.text,
}, { localOnly: true });

/** At most one row: the server keeps failing on the first writes of the queue, so all of them wait. */
const uploadBlocksTable = new Table({
    since: column.text,
    server_answered: column.integer,
}, { localOnly: true });

export const appPowerSyncSchema = new Schema({
    programs: programsTable,
    program_user: programUserTable,
    boat_types: boatTypesTable,
    boats: boatsTable,
    products: productsTable,
    trips: tripsTable,
    ticket_types: ticketTypesTable,
    bookings: bookingsTable,
    booking_tickets: bookingTicketsTable,
    water_routes: waterRoutesTable,
    template_days: templateDaysTable,
    template_day_slots: templateDaySlotsTable,
    template_day_dates: templateDayDatesTable,
    guides: guidesTable,
    voyages: voyagesTable,
    passengers: passengersTable,
    check_ins: checkInsTable,
    voyage_boat: voyageBoatTable,
    voyage_guide: voyageGuideTable,
    upload_notices: uploadNoticesTable,
    upload_blocks: uploadBlocksTable,
});

/** @type {import('@powersync/web').Table} */
export const appProgramsPowerSyncTable = appPowerSyncSchema.props.programs;

/** @type {import('@powersync/web').Table} */
export const appProgramUserPowerSyncTable = appPowerSyncSchema.props.program_user;

/** @type {import('@powersync/web').Table} */
export const appBoatTypesPowerSyncTable = appPowerSyncSchema.props.boat_types;

/** @type {import('@powersync/web').Table} */
export const appBoatsPowerSyncTable = appPowerSyncSchema.props.boats;

/** @type {import('@powersync/web').Table} */
export const appProductsPowerSyncTable = appPowerSyncSchema.props.products;

/** @type {import('@powersync/web').Table} */
export const appTripsPowerSyncTable = appPowerSyncSchema.props.trips;

/** @type {import('@powersync/web').Table} */
export const appTicketTypesPowerSyncTable = appPowerSyncSchema.props.ticket_types;

/** @type {import('@powersync/web').Table} */
export const appBookingsPowerSyncTable = appPowerSyncSchema.props.bookings;

/** @type {import('@powersync/web').Table} */
export const appBookingTicketsPowerSyncTable = appPowerSyncSchema.props.booking_tickets;

/** @type {import('@powersync/web').Table} */
export const appWaterRoutesPowerSyncTable = appPowerSyncSchema.props.water_routes;

/** @type {import('@powersync/web').Table} */
export const appTemplateDaysPowerSyncTable = appPowerSyncSchema.props.template_days;

/** @type {import('@powersync/web').Table} */
export const appTemplateDaySlotsPowerSyncTable = appPowerSyncSchema.props.template_day_slots;

/** @type {import('@powersync/web').Table} */
export const appTemplateDayDatesPowerSyncTable = appPowerSyncSchema.props.template_day_dates;

/** @type {import('@powersync/web').Table} */
export const appGuidesPowerSyncTable = appPowerSyncSchema.props.guides;

/** @type {import('@powersync/web').Table} */
export const appVoyagesPowerSyncTable = appPowerSyncSchema.props.voyages;

/** @type {import('@powersync/web').Table} */
export const appPassengersPowerSyncTable = appPowerSyncSchema.props.passengers;

/** @type {import('@powersync/web').Table} */
export const appCheckInsPowerSyncTable = appPowerSyncSchema.props.check_ins;

/** @type {import('@powersync/web').Table} */
export const appVoyageBoatPowerSyncTable = appPowerSyncSchema.props.voyage_boat;

/** @type {import('@powersync/web').Table} */
export const appVoyageGuidePowerSyncTable = appPowerSyncSchema.props.voyage_guide;
