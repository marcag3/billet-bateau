import type { LockContext, PowerSyncDatabase, TriggerRemoveCallback, WebDBAdapter } from "@powersync/web";

/**
 * Whether the triggers of the lists stay in the file of the database, where the writes of every tab reach them. Not when
 * all the tabs share one connection: temporary triggers then see everything.
 *
 * @param db once it is open
 */
export function hasStoredTriggers(db: PowerSyncDatabase): boolean {
    const { enableMultiTabs, requiresPersistentTriggers } = (db.database as WebDBAdapter).getConfiguration();

    return !enableMultiTabs || requiresPersistentTriggers;
}

/**
 * Lets the lists of this tab follow the rows that another tab writes or receives, when each tab opens the local database
 * itself, as on a phone. PowerSync notes the changed rows with triggers, temporary by default: these only see the writes
 * of their own tab. Kept in the file of the database, they see all of them.
 *
 * PowerSync removes those of a tab that is gone at the next start, and every 2 minutes.
 *
 * @param db before its lists load
 * @returns removes those of this tab, as they hold copies of the changed rows. To call before the database closes.
 * `eraseLocalData()` removes those of every tab
 */
export function followChangesOfOtherTabs(db: PowerSyncDatabase): () => Promise<void> {
    if (!hasStoredTriggers(db)) {
        return async () => undefined;
    }

    const { triggers } = db;
    const createDiffTrigger = triggers.createDiffTrigger.bind(triggers);
    const active = new Set<Promise<TriggerRemoveCallback>>();
    let isStopped = false;

    triggers.createDiffTrigger = async (options) => {
        if (isStopped) {
            throw new Error("The local database is closing.");
        }

        const create = (setupContext: LockContext) => createDiffTrigger({ ...options, setupContext, useStorage: true });
        // In one transaction, the file is written once rather than for each statement.
        const creation = options.setupContext ? create(options.setupContext) : db.writeTransaction(create);
        active.add(creation);

        try {
            const remove = await creation;

            return async (removeOptions) => {
                active.delete(creation);
                await remove(removeOptions);
            };
        } catch (error) {
            active.delete(creation);
            throw error;
        }
    };

    return async () => {
        isStopped = true;
        const created = await Promise.allSettled(active);

        await db.writeTransaction(async (context) => {
            for (const creation of created) {
                if (creation.status === "fulfilled") {
                    await creation.value({ context });
                }
            }
        });
    };
}

/** What `cleanupResources()` uses of the database. */
type CleanedDatabase = {
    logger: PowerSyncDatabase["logger"];
    database: { writeLock: (work: (context: LockContext) => Promise<void>) => Promise<void> };
};

/**
 * Makes PowerSync remove what a closed tab left in one transaction. It writes the file for each trigger otherwise, about
 * 70 times at each start on a phone, for a third of a second on a computer.
 *
 * @param db right after its constructor, with nothing awaited in between: the constructor starts the cleanup, which
 * runs a moment later
 */
export function cleanUpInOneTransaction(db: PowerSyncDatabase): void {
    // Their public type leaves this out.
    const triggers = db.triggers as unknown as { cleanupResources: () => Promise<void> };
    const { cleanupResources } = triggers;
    const cleaned: CleanedDatabase = {
        logger: db.logger,
        database: { writeLock: (work) => db.database.writeTransaction(work) },
    };
    const inOneTransaction = Object.create(triggers, { db: { value: cleaned } }) as typeof triggers;

    triggers.cleanupResources = () => cleanupResources.call(inOneTransaction);
}
