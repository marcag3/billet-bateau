import { createCollection, localOnlyCollectionOptions } from '@tanstack/db';
import { tanstackCollectionDefaults } from '../../powersync/collection-defaults';

/** A collection in memory, with the same automatic indexes as the collections of the app. */
export function localCollection<T extends { id?: unknown }>(rows: T[] = []) {
    return createCollection({
        ...localOnlyCollectionOptions({ getKey: (row: T) => String(row.id), initialData: rows }),
        ...tanstackCollectionDefaults,
    });
}
