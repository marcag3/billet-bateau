import {
    BasicIndex,
    createCollection,
    type Collection,
    type CollectionConfig,
    type InferSchemaOutput,
    type SyncConfig,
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

type CollectionReports = {
    onDeserializationError: LocalDatabaseOptions['onDeserializationError'];
    /** The rows could not be read: the collection stays in error until TanStack DB empties it, then loads it again. */
    onLoadFailed: (error: unknown) => void;
    onLoaded: () => void;
};

/**
 * Tells how each load of the collection ends. Not with `collection.on('status:change')`: TanStack DB drops its
 * listeners when it empties a collection that nothing used for 5 minutes, and the next load would tell nobody.
 */
function reportLoads<T extends object, TKey extends string | number>(
    config: SyncConfig<T, TKey>,
    { onLoadFailed, onLoaded }: Pick<CollectionReports, 'onLoadFailed' | 'onLoaded'>,
): SyncConfig<T, TKey> {
    return {
        ...config,
        sync: (params) =>
            config.sync({
                ...params,
                // The status tells the end of this load from the late end of an earlier one, which TanStack DB ignores.
                markReady: () => {
                    params.markReady();
                    if (params.collection.status === 'ready') {
                        onLoaded();
                    }
                },
                markError: (error) => {
                    params.markError(error);
                    if (params.collection.status === 'error') {
                        onLoadFailed(error);
                    }
                },
            }),
    };
}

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
    return (database: PowerSyncDatabase, { onDeserializationError, ...loads }: CollectionReports) => {
        const options = createOptions({ database, onDeserializationError });
        const collection = createCollection({
            id,
            ...tanstackCollectionDefaults,
            ...options,
            sync: reportLoads(options.sync, loads),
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
