import {
    BasicIndex,
    createCollection,
    type Collection,
    type CollectionConfig,
    type InferSchemaOutput,
    type UtilsRecord,
} from '@tanstack/db';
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

export function createAppPowerSyncCollection<
    TSchema extends StandardSchemaV1,
    TKey extends string | number,
    TUtils extends UtilsRecord,
>(
    id: string,
    config: Omit<
        CollectionConfig<InferSchemaOutput<TSchema>, TKey, TSchema, TUtils>,
        'id' | 'defaultIndexType' | 'autoIndex' | 'utils'
    > & { schema: TSchema; utils: TUtils },
) {
    const collection = createCollection({
        id,
        ...tanstackCollectionDefaults,
        ...config,
    });

    collection.onFirstReady(() => {
        rebuildCollectionIndexes(collection);
    });

    return collection;
}
