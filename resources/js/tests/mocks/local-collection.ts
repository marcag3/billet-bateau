import { createCollection, localOnlyCollectionOptions, type SyncConfig } from '@tanstack/db';
import { tanstackCollectionDefaults } from '../../powersync/collection-defaults';

/** A collection in memory, with the same automatic indexes as the collections of the app. */
export function localCollection<T extends { id?: unknown }>(
    rows: T[] = [],
    /** Runs before each update is written. When it throws, the write fails and the row comes back as it was. */
    onUpdate?: () => Promise<void>,
) {
    return createCollection({
        ...localOnlyCollectionOptions({ getKey: (row: T) => String(row.id), initialData: rows, onUpdate }),
        ...tanstackCollectionDefaults,
    });
}

/** A collection that loads until `finish()`. */
export function loadingCollection<T extends { id: string }>(rows: T[]) {
    let finish!: () => void;
    const sync: SyncConfig<T, string>['sync'] = ({ begin, write, commit, markReady }) => {
        finish = () => {
            begin();
            rows.forEach((value) => write({ type: 'insert', value }));
            commit();
            markReady();
        };
    };
    const collection = createCollection<T, string>({
        ...tanstackCollectionDefaults,
        getKey: ({ id }) => id,
        sync: { sync },
    });
    collection.startSyncImmediate();

    return { collection, finish: () => finish() };
}
