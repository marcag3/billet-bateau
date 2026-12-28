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

    const all = (sql: string, params: unknown[] = []) =>
        sqlite.prepare(sql).all(...(params as SQLInputValue[])) as Record<string, unknown>[];
    const complete = vi.fn(async () => {
        queue.length = 0;
    });
    const db = {
        execute: async (sql: string, params: unknown[] = []) => {
            sqlite.prepare(sql).run(...(params as SQLInputValue[]));
        },
        getOptional: async (sql: string, params: unknown[] = []) => all(sql, params)[0] ?? null,
        getClientId: async () => 'device',
        writeTransaction: async (callback: (tx: unknown) => Promise<unknown>) => callback(db),
        getCrudBatch: async () =>
            queue.length === 0
                ? null
                : {
                      crud: queue.map((write) => ({
                          id: write.id,
                          op: write.op,
                          table: write.type,
                          opData: write.data,
                          previousValues: write.old,
                          metadata: write.metadata,
                          toJSON: () => write,
                      })),
                      complete,
                  },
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
