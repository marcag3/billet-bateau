import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { boatsSchema } from '../../powersync/boats.collection';
import { programSchema } from '../../powersync/programs.collection';
import { programUserSchema } from '../../powersync/program-user.collection';
import { productsSchema } from '../../powersync/products.collection';
import { tripsSchema } from '../../powersync/trips.collection';

const schemas = Object.values(
    import.meta.glob<Record<string, unknown>>('../../powersync/*.collection.ts', { eager: true }),
).flatMap((module) => Object.entries(module).filter((entry): entry is [string, z.ZodObject] => entry[1] instanceof z.ZodObject));

describe('PowerSync collection Zod schemas', () => {
    it.each(schemas)('%s takes the rows that it gives: a change of one column checks the whole row', (_name, schema) => {
        const samples = [1, '2026-06-15T15:00:00Z', '#08758A', 'text'];
        const row = Object.fromEntries(
            Object.entries(schema.shape).map(([column, field]) => [
                column,
                samples.find((sample) => (field as z.ZodType).safeParse(sample).success),
            ]),
        );
        const given = schema.parse(row);

        expect(schema.parse(given)).toEqual(given);
    });

    it('parses program rows without timestamp columns', () => {
        const parsed = programSchema.parse({
            id: '01HQABCDEFGHJKMNPQRSTVWXYZ',
            name: 'Dockside',
            description: null,
            theme_color: '#08758A',
            is_active: 1,
            slug: 'dockside',
            booking_questions: '[]',
            start_date: '2026-06-01',
            end_date: '2026-09-30',
            line_1: null,
            line_2: null,
            city: null,
            postal_code: null,
            country: null,
            banner_object_key: null,
            banner_mime_type: null,
            banner_size_bytes: null,
            banner_etag: null,
            banner_uploaded_at: null,
        });
        expect(parsed.id).toBe('01HQABCDEFGHJKMNPQRSTVWXYZ');
        expect(parsed.name).toBe('Dockside');
        expect(parsed.is_active).toBe(true);
    });

    it('takes a program whose description is over the limit of the form: any change of a row checks all of it', () => {
        const description = 'a'.repeat(1200);

        expect(programSchema.parse({ id: '01HQABCDEFGHJKMNPQRSTVWXYZ', description }).description).toBe(description);
    });

    it('parses program is_active from in-memory boolean rows', () => {
        const parsed = programSchema.parse({
            id: '01HQABCDEFGHJKMNPQRSTVWXYZ',
            name: 'Dockside',
            description: null,
            theme_color: '#08758A',
            is_active: true,
            slug: 'dockside',
            booking_questions: '[]',
            start_date: '2026-06-01',
            end_date: '2026-09-30',
            line_1: null,
            line_2: null,
            city: null,
            postal_code: null,
            country: null,
            banner_object_key: null,
            banner_mime_type: null,
            banner_size_bytes: null,
            banner_etag: null,
            banner_uploaded_at: null,
        });
        expect(parsed.is_active).toBe(true);
    });

    it('parses program_user rows with composite id alias', () => {
        const parsed = programUserSchema.parse({
            id: '01HQBBBBBBBBBBBBBBBBBBBBBB.01HQCCCCCCCCCCCCCCCCCCCCCC',
            program_id: '01HQBBBBBBBBBBBBBBBBBBBBBB',
            user_id: '01HQCCCCCCCCCCCCCCCCCCCCCC',
            role: 'owner',
        });
        expect(parsed.role).toBe('owner');
        expect(parsed.program_id).toBe('01HQBBBBBBBBBBBBBBBBBBBBBB');
    });

    it('parses boat rows without timestamp columns', () => {
        const parsed = boatsSchema.parse({
            id: '01HQABCDEFGHJKMNPQRSTVWXYZ',
            boat_type_id: null,
            program_id: '01HQBBBBBBBBBBBBBBBBBBBBBB',
            name: 'Launch',
            capacity: 12,
            notes: null,
        });
        expect(parsed.name).toBe('Launch');
    });

    it('parses product rows without timestamp columns', () => {
        const parsed = productsSchema.parse({
            id: '01HQABCDEFGHJKMNPQRSTVWXYZ',
            program_id: '01HQBBBBBBBBBBBBBBBBBBBBBB',
            boat_type_id: null,
            water_route_id: null,
            capacity: 10,
            name: 'Rabaska tour',
            description: null,
            banner_object_key: null,
            banner_mime_type: null,
            banner_size_bytes: null,
            banner_etag: null,
            banner_uploaded_at: null,
        });
        expect(parsed.capacity).toBe(10);
    });

    it('parses trip rows with product_id', () => {
        const parsed = tripsSchema.parse({
            id: '01HQCCCCCCCCCCCCCCCCCCCCCC',
            program_id: '01HQBBBBBBBBBBBBBBBBBBBBBB',
            product_id: '01HQABCDEFGHJKMNPQRSTVWXYZ',
            scheduled_departure_at: '2026-08-10T15:30:00.000Z',
        });
        expect(parsed.product_id).toBe('01HQABCDEFGHJKMNPQRSTVWXYZ');
        expect(parsed.scheduled_departure_at).toBeInstanceOf(Date);
    });
});
