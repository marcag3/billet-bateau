import type { ErrorEvent } from "@sentry/vue";
import { fetchFromServer } from "./services/http.client";

/** Also in the scripts that the page never ran, where `sentryVitePlugin` writes it (`vite.config.ts`). */
const DEBUG_ID = /sentry-dbid-([0-9a-f-]{36})/;

/** Long enough for the cache of the service worker, which holds every script. */
const READ_TIMEOUT_MS = 5_000;

const debugIds = new Map<string, Promise<string | undefined>>();

async function readDebugId(script: string): Promise<string | undefined> {
    try {
        const response = await fetchFromServer(script, {
            isSessionless: true,
            signal: AbortSignal.timeout(READ_TIMEOUT_MS),
        });
        const debugId = response.ok ? DEBUG_ID.exec(await response.text())?.[1] : undefined;
        if (debugId !== undefined) {
            return debugId;
        }
    } catch {
        // The error is worth sending with a minified stack.
    }

    debugIds.delete(script);

    return undefined;
}

/**
 * Names the source map of each script in the stacks. The SDK only knows the scripts that ran in the page: an error
 * of the worker of PowerSync comes with its stack, but its debug id stays in the worker.
 *
 * @param event
 */
export async function addDebugImages(event: ErrorEvent): Promise<ErrorEvent> {
    const images = event.debug_meta?.images ?? [];
    const known = new Set(images.map((image) => ("code_file" in image ? image.code_file : undefined)));
    const scripts = new Set(
        (event.exception?.values ?? [])
            .flatMap((exception) => exception.stacktrace?.frames ?? [])
            .flatMap(({ filename }) => filename ?? [])
            .filter((file) => file.startsWith(`${window.location.origin}/`) && file.endsWith(".js") && !known.has(file)),
    );

    const added = await Promise.all(
        [...scripts].map(async (script) => {
            const reading = debugIds.get(script) ?? readDebugId(script);
            debugIds.set(script, reading);
            const debugId = await reading;

            return debugId === undefined ? [] : [{ type: "sourcemap" as const, code_file: script, debug_id: debugId }];
        }),
    );

    return added.flat().length === 0
        ? event
        : { ...event, debug_meta: { ...event.debug_meta, images: [...images, ...added.flat()] } };
}
