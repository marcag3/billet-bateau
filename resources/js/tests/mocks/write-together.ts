import { createTransaction } from '@tanstack/db';

type LocalUtils = { acceptMutations: (transaction: unknown) => void };

/** `writeTogether()` for the collections in memory of `localCollection()`. */
export async function writeTogetherInMemory(_database: unknown, mutate: () => unknown): Promise<void> {
    const transaction = createTransaction({
        autoCommit: false,
        mutationFn: async ({ transaction: { mutations, ...rest } }) => {
            for (const collection of new Set(mutations.map((mutation) => mutation.collection))) {
                (collection.utils as unknown as LocalUtils).acceptMutations({ ...rest, mutations });
            }
        },
    });
    transaction.mutate(() => void mutate());
    await transaction.commit();
}
