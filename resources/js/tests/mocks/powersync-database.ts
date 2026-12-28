/// <reference types="node" />
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { CommonPowerSyncDatabase } from '@powersync/common';
import { vi } from 'vitest';
import { appPowerSyncSchema } from '../../powersync/app.powersync-schema';

type QueuedWrite = {
    op_id?: number;
    tx_id?: number;
    op: 'PUT' | 'PATCH' | 'DELETE';
    type: string;
    id: string;
    data?: Record<string, unknown>;
    old?: Record<string, unknown>;
    metadata?: string;
};

/**
 * The tables of the app in a real SQLite database, with an upload queue. The happy-dom tests cannot
 * run PowerSync itself, which needs its WebAssembly build and a worker.
 */
export function createTestDatabase(queue: QueuedWrite[] = []) {
    const sqlite = new DatabaseSync(':memory:');
    for (const [table, { columns }] of Object.entries(appPowerSyncSchema.props)) {
        const names = ['id', ...columns.map((column) => column.name)];
        sqlite.exec(`CREATE TABLE "${table}" (${names.map((name) => `"${name}"`).join(', ')})`);
    }

    sqlite.exec('CREATE TABLE ps_crud (id INTEGER PRIMARY KEY, data TEXT, tx_id INTEGER)');

    const all = (sql: string, params: unknown[] = []) =>
        sqlite.prepare(sql).all(...(params as SQLInputValue[])) as Record<string, unknown>[];
    /** @param count How many writes leave the queue. */
    const complete = vi.fn(async (count: number) => {
        queue.splice(0, count);
    });
    const toCrudEntry = (write: QueuedWrite) => ({
        id: write.id,
        op: write.op,
        table: write.type,
        transactionId: write.tx_id,
        opData: write.data,
        previousValues: write.old,
        metadata: write.metadata,
        toJSON: () => write,
    });
    /** Like PowerSync: the writes of a transaction together, and the end of one ends those before it. */
    async function* getCrudTransactions() {
        const writes = [...queue];
        let end = 0;
        while (end < writes.length) {
            const start = end;
            const txId = writes[start]?.tx_id;
            do {
                end++;
            } while (txId !== undefined && writes[end]?.tx_id === txId);
            const count = end;
            yield { crud: writes.slice(start, count).map(toCrudEntry), complete: () => complete(count) };
        }
    }
    const watchers = new Set<() => void>();
    /** Like PowerSync, after a change of the tables. */
    let isInTransaction = false;
    const tellWatchers = () => {
        if (!isInTransaction) {
            watchers.forEach((read) => queueMicrotask(read));
        }
    };
    const db = {
        execute: async (sql: string, params: unknown[] = []) => {
            sqlite.prepare(sql).run(...(params as SQLInputValue[]));
            tellWatchers();
        },
        watch: (
            sql: string,
            params: unknown[],
            { onResult }: { onResult: (result: { array: Record<string, unknown>[] }) => void },
            { signal }: { signal: AbortSignal },
        ) => {
            const read = () => {
                if (!signal.aborted) {
                    onResult({ array: all(sql, params) });
                }
            };
            watchers.add(read);
            queueMicrotask(read);
        },
        getOptional: async (sql: string, params: unknown[] = []) => all(sql, params)[0] ?? null,
        getClientId: async () => 'device',
        writeTransaction: async (callback: (tx: unknown) => Promise<unknown>) => {
            isInTransaction = true;
            try {
                return await callback(db);
            } finally {
                isInTransaction = false;
                tellWatchers();
            }
        },
        getCrudTransactions,
    };

    return {
        db: db as unknown as CommonPowerSyncDatabase,
        complete,
        all,
        insert(table: string, row: Record<string, string | number>) {
            const columns = Object.keys(row);
            sqlite
                .prepare(`INSERT INTO "${table}" (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
                .run(...Object.values(row));
        },
    };
}
