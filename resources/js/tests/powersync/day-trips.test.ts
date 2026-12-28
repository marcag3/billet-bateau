import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shallowRef } from 'vue';
import { applyTemplateDay, clearDay } from '../../powersync/day-trips';
import { LocalDataNotReadyError } from '../../powersync/local-writes';
import { localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ collections: {} as Record<string, { value: unknown }> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext({ collections: mocks.collections }),
}));

type Row = { id: string } & Record<string, unknown>;

const DAY = { programId: 'program-1', timezone: 'America/Toronto', date: '2026-07-01' };

function open(rows: Partial<Record<'trips' | 'bookings' | 'template_day_slots', Row[]>> = {}) {
    const trips = localCollection<Row>(rows.trips);
    const products = localCollection<Row>([
        { id: 'product-1', program_id: 'program-1' },
        { id: 'product-2', program_id: 'program-1' },
        { id: 'product-elsewhere', program_id: 'program-2' },
    ]);
    const bookings = localCollection<Row>(rows.bookings);
    mocks.collections = {
        trips: shallowRef(trips),
        products: shallowRef(products),
        bookings: shallowRef(bookings),
        template_day_slots: shallowRef(localCollection<Row>(rows.template_day_slots)),
    };

    return {
        trips,
        products,
        bookings,
        tripIds: () => trips.toArray.map(({ id }) => id).sort(),
        /** By time: ids made in the same millisecond have no order. */
        createdTrips: () =>
            [...trips.toArray].sort((a, b) =>
                String(a.scheduled_departure_at) < String(b.scheduled_departure_at) ? -1 : 1,
            ),
    };
}

function slot(time: string, columns: Record<string, unknown> = {}): Row {
    return {
        id: `slot-${time}`,
        template_day_id: 'template-day-1',
        product_id: 'product-1',
        sort_order: 0,
        departure_time: `${time}:00`,
        ticket_setup: null,
        ...columns,
    };
}

beforeEach(() => {
    vi.stubEnv('TZ', 'Asia/Tokyo');
});

afterEach(() => {
    vi.unstubAllEnvs();
});

describe('applying a template day', () => {
    it('creates a trip for each of its slots, with the product and the constraints of the slot', async () => {
        const constraints = JSON.stringify({ policy: 'custom', allowed_ticket_type_ids: ['adult'], min_per_booking: 2 });
        const { createdTrips } = open({
            template_day_slots: [
                slot('11:00', { sort_order: 1, product_id: 'product-2' }),
                // Its former details do not count: only its product does.
                slot('10:00', { ticket_setup: constraints, capacity: 99, boat_type_id: 'gone' }),
                slot('12:00', { template_day_id: 'other' }),
            ],
        });

        const result = await applyTemplateDay('template-day-1', DAY);

        expect(result).toEqual({ createdCount: 2, actionIds: [], withoutProduct: [], notSaved: [] });
        expect(createdTrips()).toMatchObject([
            {
                program_id: 'program-1',
                product_id: 'product-1',
                scheduled_departure_at: '2026-07-01T14:00:00.000Z',
                ticket_setup: constraints,
            },
            { product_id: 'product-2', scheduled_departure_at: '2026-07-01T15:00:00.000Z', ticket_setup: null },
        ]);
    });

    it('keeps the time of the program on the day when its clocks change', async () => {
        const { createdTrips } = open({ template_day_slots: [slot('01:00'), slot('10:00')] });

        await applyTemplateDay('template-day-1', { ...DAY, date: '2026-03-08' });

        expect(createdTrips().map((trip) => trip.scheduled_departure_at)).toEqual([
            '2026-03-08T06:00:00.000Z',
            '2026-03-08T14:00:00.000Z',
        ]);
    });

    it('gives back the slots without a product of the program', async () => {
        const { products, createdTrips } = open({
            template_day_slots: [
                slot('08:00', { product_id: 'product-2' }),
                // Would match a product by its details: only a choice counts.
                slot('09:00', { product_id: null, capacity: 12, boat_type_id: null, water_route_id: null }),
                slot('10:00'),
                slot('11:00', { product_id: 'product-elsewhere' }),
            ],
        });
        products.delete('product-2');

        const result = await applyTemplateDay('template-day-1', DAY);

        expect(result).toMatchObject({
            createdCount: 1,
            withoutProduct: [{ id: 'slot-08:00' }, { id: 'slot-09:00' }, { id: 'slot-11:00' }],
            notSaved: [],
        });
        expect(createdTrips()).toHaveLength(1);
    });

    it('goes on after a trip that the device refuses, and gives back its slot', async () => {
        const { trips, createdTrips } = open({ template_day_slots: [slot('09:00'), slot('10:00'), slot('11:00')] });
        const insert = trips.insert.bind(trips);
        vi.spyOn(trips, 'insert').mockImplementation((row, config) => {
            if (String((row as Row).scheduled_departure_at).includes('T14:00')) {
                throw new Error('Disk full');
            }
            return insert(row, config);
        });

        const result = await applyTemplateDay('template-day-1', DAY);

        expect(result).toMatchObject({ createdCount: 2, withoutProduct: [], notSaved: [{ id: 'slot-10:00' }] });
        expect(createdTrips().map((trip) => trip.scheduled_departure_at)).toEqual([
            '2026-07-01T13:00:00.000Z',
            '2026-07-01T15:00:00.000Z',
        ]);
    });

    it('finishes in the program of the day when the device drops its data for another one', async () => {
        const { trips, products, createdTrips } = open({ template_day_slots: [slot('09:00'), slot('10:00')] });
        const insert = trips.insert.bind(trips);
        vi.spyOn(trips, 'insert').mockImplementation((row, config) => {
            if (products.has('product-1')) {
                products.delete('product-1');
            }
            return insert(row, config);
        });

        await expect(applyTemplateDay('template-day-1', DAY)).resolves.toMatchObject({ createdCount: 2 });
        expect(createdTrips().map((trip) => trip.program_id)).toEqual(['program-1', 'program-1']);
    });

    it('does nothing for a template day without a slot', async () => {
        const { createdTrips } = open();

        const result = await applyTemplateDay('template-day-1', DAY);

        expect(result).toEqual({ createdCount: 0, actionIds: [], withoutProduct: [], notSaved: [] });
        expect(createdTrips()).toEqual([]);
    });

    it.each(['trips', 'products', 'template_day_slots'])('rejects while the %s are not ready', async (name) => {
        open({ template_day_slots: [slot('10:00')] });
        mocks.collections[name].value = null;

        await expect(applyTemplateDay('template-day-1', DAY)).rejects.toThrow(LocalDataNotReadyError);
    });
});

describe('clearing a day', () => {
    const trip = (id: string, at = '2026-07-01T14:00:00Z'): Row => ({
        id,
        program_id: 'program-1',
        scheduled_departure_at: new Date(at),
    });

    it('deletes only the trips given, also late in the evening of the program', async () => {
        const { tripIds } = open({ trips: [trip('a'), trip('late', '2026-07-02T03:30:00Z'), trip('synced-since')] });

        await expect(clearDay(['a', 'late'], DAY)).resolves.toEqual({ deletedCount: 2, failedCount: 0, actionIds: [] });
        expect(tripIds()).toEqual(['synced-since']);
    });

    it('keeps the trips booked, moved or deleted since they were announced', async () => {
        const { tripIds } = open({
            trips: [trip('free'), trip('booked'), trip('cancelled-booking'), trip('moved', '2026-07-02T14:00:00Z')],
            bookings: [
                { id: 'b1', trip_id: 'booked', deleted_at: null },
                { id: 'b2', trip_id: 'cancelled-booking', deleted_at: '2026-06-01T10:00:00Z' },
            ],
        });

        const result = await clearDay(['free', 'booked', 'cancelled-booking', 'moved', 'gone'], DAY);

        expect(result).toEqual({ deletedCount: 1, failedCount: 0, actionIds: [] });
        expect(tripIds()).toEqual(['booked', 'cancelled-booking', 'moved']);
    });

    it('keeps a trip booked while the ones before it are deleted', async () => {
        const { trips, bookings, tripIds } = open({ trips: [trip('a'), trip('b')] });
        const remove = trips.delete.bind(trips);
        vi.spyOn(trips, 'delete').mockImplementation((id, config) => {
            bookings.insert({ id: 'booking', trip_id: 'b', deleted_at: null });
            return remove(id, config);
        });

        await expect(clearDay(['a', 'b'], DAY)).resolves.toEqual({ deletedCount: 1, failedCount: 0, actionIds: [] });
        expect(tripIds()).toEqual(['b']);
    });

    it('goes on after a trip that the device refuses to delete, and counts it', async () => {
        const { trips, tripIds } = open({ trips: [trip('a'), trip('b'), trip('c')] });
        const remove = trips.delete.bind(trips);
        vi.spyOn(trips, 'delete').mockImplementation((id, config) => {
            if (id === 'b') {
                throw new Error('Disk full');
            }
            return remove(id, config);
        });

        await expect(clearDay(['a', 'b', 'c'], DAY)).resolves.toEqual({ deletedCount: 2, failedCount: 1, actionIds: [] });
        expect(tripIds()).toEqual(['b']);
    });

    it.each(['trips', 'bookings'])('rejects while the %s are not ready', async (name) => {
        const { tripIds } = open({ trips: [trip('a')] });
        mocks.collections[name].value = null;

        await expect(clearDay(['a'], DAY)).rejects.toThrow(LocalDataNotReadyError);
        expect(tripIds()).toEqual(['a']);
    });
});
