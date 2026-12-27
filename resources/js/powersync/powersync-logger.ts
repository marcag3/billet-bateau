import { LogLevels, type LogRecord, type PowerSyncLogger } from "@powersync/common";
import * as Sentry from "@sentry/vue";
import {
    formatSyncErrorMessage,
    shouldSuppressPowerSyncErrorForSentry,
} from "./sync-health";
import { syncHealthSnapshot } from "./sync-health-state";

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

            const snapshot = syncHealthSnapshot.value;

            // PowerSync logs « Sync error » and gives the cause apart.
            const messages = [
                mainMessage,
                formatSyncErrorMessage(record.error),
            ].filter((message) => message.length > 0);

            if (
                messages.some((message) =>
                    shouldSuppressPowerSyncErrorForSentry(message, {
                        browserOnline: snapshot.browserOnline,
                        connectingSinceMs: snapshot.connectingSinceMs,
                        downloadFaultSinceMs: snapshot.downloadFaultSinceMs,
                        nowMs: Date.now(),
                    }),
                )
            ) {
                return;
            }

            Sentry.captureMessage(`PowerSync error: ${mainMessage}`, {
                level: "error",
                extra: extraData,
            });
        },
    };
}
