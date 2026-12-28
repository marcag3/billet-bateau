import { createCollection, localOnlyCollectionOptions, type SyncConfig } from '@tanstack/db';
import { tanstackCollectionDefaults } from '../../powersync/collection-defaults';

/** A collection in memory, with the same automatic indexes as the collections of the app. */
export function localCollection<T extends { id?: unknown }>(rows: T[] = []) {
    return createCollection({
        ...localOnlyCollectionOptions({ getKey: (row: T) => String(row.id), initialData: rows }),
        ...tanstackCollectionDefaults,
    });
}

/** A collection that loads until `finish()` or `fail()`. */
export function loadingCollection<T extends { id: string }>(rows: T[]) {
    let finish!: () => void;
    let fail!: () => void;
    const sync: SyncConfig<T, string>['sync'] = ({ begin, write, commit, markReady, markError }) => {
        finish = () => {
            begin();
            rows.forEach((value) => write({ type: 'insert', value }));
            commit();
            markReady();
        };
        fail = () => markError(new Error('disk I/O error'));
    };
    const collection = createCollection<T, string>({
        ...tanstackCollectionDefaults,
        getKey: ({ id }) => id,
        sync: { sync },
    });
    collection.startSyncImmediate();

    return { collection, finish: () => finish(), fail: () => fail() };
}
