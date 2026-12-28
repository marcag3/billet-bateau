import { LogLevels, type LogRecord, type PowerSyncLogger } from "@powersync/common";
import * as Sentry from "@sentry/vue";
import { reportPowerSyncError } from "./sentry-report";
import { readSyncError } from "./sync-error";
import { syncState } from "./sync-health-state";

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
 * PowerSync logger passed to `new PowerSyncDatabase({ logger })`: records breadcrumbs,
 * forwards warnings/errors to the console and reports errors to Sentry.
 *
 * @param options
 * @param options.onWorkerError
 */
export function createPowerSyncLogger(
    options: { onWorkerError?: () => void } = {},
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

            if (mainMessage.startsWith(WORKER_ERROR_MESSAGE)) {
                options.onWorkerError?.();
            }

            // PowerSync gives the cause apart from the message, or in it.
            const causes = [record.message, record.error].map(
                (error) => readSyncError(error)?.cause ?? "other",
            );
            const isExpected =
                syncState.value.isNetworkMissing ||
                causes.some((cause) => cause !== "other");

            if (mainMessage === FAILED_ATTEMPT_MESSAGE || isExpected) {
                return;
            }

            reportPowerSyncError(mainMessage, record.error, extraData);
        },
    };
}
