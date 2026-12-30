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

    sqlite.exec('CREATE TABLE ps_crud (id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT, tx_id INTEGER)');

    const all = (sql: string, params: unknown[] = []) =>
        sqlite.prepare(sql).all(...(params as SQLInputValue[])) as Record<string, unknown>[];
    /** A test may add writes to its queue between two uploads. */
    const readQueue = () => {
        for (const write of queue.splice(0)) {
            sqlite
                .prepare('INSERT INTO ps_crud (data, tx_id) VALUES (?, ?)')
                .run(JSON.stringify(write), write.tx_id ?? null);
        }

        return all('SELECT * FROM ps_crud ORDER BY id').map(({ id, data }) => ({
            clientId: Number(id),
            write: JSON.parse(String(data)) as QueuedWrite,
        }));
    };
    /** @param lastId The number of the last write that leaves the queue. */
    const complete = vi.fn(async (lastId: number) => {
        sqlite.prepare('DELETE FROM ps_crud WHERE id <= ?').run(lastId);
    });
    const toCrudEntry = ({ clientId, write }: ReturnType<typeof readQueue>[number]) => ({
        clientId,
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
        const writes = readQueue();
        let end = 0;
        while (end < writes.length) {
            const start = end;
            const txId = writes[start]?.write.tx_id;
            do {
                end++;
            } while (txId !== undefined && writes[end]?.write.tx_id === txId);
            const action = writes.slice(start, end).map(toCrudEntry);
            yield { crud: action, complete: () => complete(action.at(-1)!.clientId) };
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
        getAll: async (sql: string, params: unknown[] = []) => all(sql, params),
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
