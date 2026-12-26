import {
    BasicIndex,
    createCollection,
    type Collection,
    type CollectionConfig,
    type InferSchemaOutput,
    type UtilsRecord,
} from '@tanstack/db';
import type { PowerSyncDatabase } from '@powersync/web';
import type { StandardSchemaV1 } from '@standard-schema/spec';

export const tanstackCollectionDefaults = {
    defaultIndexType: BasicIndex,
    autoIndex: 'eager' as const,
};

function rebuildCollectionIndexes<T extends object, TKey extends string | number>(
    collection: Collection<T, TKey>,
): void {
    const entries = [...collection.entries()];
    for (const index of collection.indexes.values()) {
        index.build(entries);
    }
}

type LocalDatabaseOptions = {
    database: PowerSyncDatabase;
    onDeserializationError: (error: unknown) => void;
};

/**
 * Describes a collection of the local database, and returns the function that opens it.
 *
 * Each collection calls `powerSyncCollectionOptions()` itself: TypeScript loses the type of the rows
 * when that call is made here, for any table and schema.
 */
export function defineAppPowerSyncCollection<
    TSchema extends StandardSchemaV1,
    TKey extends string | number,
    TUtils extends UtilsRecord,
>(
    id: string,
    createOptions: (local: LocalDatabaseOptions) => Omit<
        CollectionConfig<InferSchemaOutput<TSchema>, TKey, TSchema, TUtils>,
        'id' | 'defaultIndexType' | 'autoIndex' | 'utils'
    > & { schema: TSchema; utils: TUtils },
    indexes: Parameters<Collection<InferSchemaOutput<TSchema>, TKey>['createIndex']>[0][],
) {
    return (database: PowerSyncDatabase, onDeserializationError: (error: unknown) => void) => {
        const collection = createCollection({
            id,
            ...tanstackCollectionDefaults,
            ...createOptions({ database, onDeserializationError }),
        });

        collection.onFirstReady(() => {
            rebuildCollectionIndexes(collection);
        });

        for (const index of indexes) {
            collection.createIndex(index);
        }

        return collection;
    };
}
