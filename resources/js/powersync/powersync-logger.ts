import { LogLevels, type LogRecord, type PowerSyncLogger } from "@powersync/common";
import * as Sentry from "@sentry/vue";
import { reportPowerSyncError } from "./sentry-report";
import { readSyncError } from "./sync-error";

function resolveLogLevelName(level: number): Sentry.SeverityLevel {
    if (level >= LogLevels.error) {
        return "error";
    }
    if (level >= LogLevels.warn) {
        return "warning";
    }
    if (level >= LogLevels.info) {
        return "info";
    }
    return "debug";
}

function resolveErrorData(error: unknown): Record<string, unknown> {
    if (error === undefined) {
        return {};
    }
    if (error instanceof Error) {
        return { error: error.message, stack: error.stack };
    }
    return { error: typeof error === "object" && error !== null ? error : String(error) };
}

/** How PowerSync words the failure of a worker, which it reports nowhere else. */
const WORKER_ERROR_MESSAGE = "Error in database or sync worker";

/** How PowerSync logs each attempt to download that fails. `watchSyncFailures()` reports the ones that last. */
const FAILED_ATTEMPT_MESSAGE = "Sync error";

/**
 * How a collection logs that it did not load, and, just before, the row that stopped it. `collections.registry.ts`
 * reports the failure once, without the number that is new in each message, and knows when the database only closes.
 */
const FAILED_LOAD_MESSAGE =
    /^(?:Could not start syncing process for|Failed to validate incoming data for) /;

/** How a collection logs that it could not read the rows that changed. */
const FAILED_FOLLOW_MESSAGE = "An error has been detected in the sync handler";

/**
 * PowerSync logger passed to `new PowerSyncDatabase({ logger })`: records breadcrumbs,
 * forwards warnings/errors to the console and reports errors to Sentry.
 *
 * @param options
 * @param options.onWorkerError answers whether it takes care of the report
 * @param options.isUnused whether the app does not use this database, or its lists no longer: before it opens, once it
 * closes, or once another tab erased it. A list may still read it, which is not a failure
 */
export function createPowerSyncLogger(
    options: { onWorkerError?: () => boolean; isUnused?: () => boolean } = {},
): PowerSyncLogger {
    const minimumLevel = import.meta.env.PROD ? LogLevels.warn : LogLevels.debug;

    return {
        log(record: LogRecord): void {
            if (record.level < minimumLevel) {
                return;
            }

            const mainMessage = record.message || "Empty log message";
            const extraData = resolveErrorData(record.error);
            const level = resolveLogLevelName(record.level);

            Sentry.addBreadcrumb({
                message: mainMessage,
                level,
                data: extraData,
                timestamp: Date.now() / 1000,
                category: "powersync",
            });

            if (level === "warning") {
                console.warn("PowerSync WARN:", mainMessage, extraData);
            }

            if (level !== "error") {
                return;
            }

            console.error("PowerSync ERROR:", mainMessage, extraData);

            if (mainMessage.startsWith(WORKER_ERROR_MESSAGE) && options.onWorkerError?.() === true) {
                return;
            }

            if (mainMessage === FAILED_FOLLOW_MESSAGE && options.isUnused?.() === true) {
                return;
            }

            // PowerSync gives the cause apart from the message, or in it.
            const causes = [record.message, record.error].map(
                (error) => readSyncError(error)?.cause ?? "other",
            );
            const isExpected = causes.some((cause) => cause !== "other");

            if (
                mainMessage === FAILED_ATTEMPT_MESSAGE ||
                FAILED_LOAD_MESSAGE.test(mainMessage) ||
                isExpected
            ) {
                return;
            }

            reportPowerSyncError(mainMessage, record.error, extraData);
        },
    };
}
