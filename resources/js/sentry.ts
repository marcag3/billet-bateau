import type { App } from "vue";
import * as Sentry from "@sentry/vue";

const sensitiveKeyDenyList = { deny: ["forwarded", "-ip", "remote-", "via", "-user"] };

/**
 * Sentry v11 collects user info, cookies and bodies by default (former `sendDefaultPii: true`).
 * This mirrors the v10 `sendDefaultPii: false` baseline from the v11 migration guide.
 */
const restrictedDataCollection = {
    userInfo: false,
    cookies: false,
    httpHeaders: {
        request: sensitiveKeyDenyList,
        response: sensitiveKeyDenyList,
    },
    httpBodies: [],
    urlQueryParams: sensitiveKeyDenyList,
    genAI: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    graphQL: { document: false, variables: false },
} satisfies NonNullable<Parameters<typeof Sentry.init>[0]>["dataCollection"];

const FILTERED = "[Filtered]";

/** Longer than a commit hash and than the names of the built files. */
const TOKEN = /[A-Za-z0-9]{64,}/g;

/** Also matches in an address that is itself a parameter of another one (`?redirect=%2F…%3Ftoken%3D…`). */
const SECRET_QUERY_PARAMETER = /((?:^|[?&]|%3F|%26)(?:token|email)(?:=|%3D))[^&#\s"'<>]+/gi;

/**
 * Links sent by email carry their token in the path or in the parameters, and the SDK copies addresses in many
 * places: request, referrer, breadcrumbs, messages, stack frames, props of the component.
 */
function withoutTokens(value: unknown): unknown {
    if (typeof value === "string") {
        return value
            .replace(SECRET_QUERY_PARAMETER, `$1${FILTERED}`)
            .replace(TOKEN, FILTERED);
    }

    if (Array.isArray(value)) {
        return value.map(withoutTokens);
    }

    if (value !== null && typeof value === "object") {
        return Object.fromEntries(
            Object.entries(value).map(([key, item]) => [key, withoutTokens(item)]),
        );
    }

    return value;
}

/** The SDK never sends its metadata, which hold live and circular objects. */
function scrubEvent(event: Sentry.ErrorEvent): Sentry.ErrorEvent {
    const { sdkProcessingMetadata, ...sent } = event;

    return { ...(withoutTokens(sent) as Sentry.ErrorEvent), sdkProcessingMetadata };
}

/** Links sent by email carry their token after the `#` too: it must not leave the browser. */
function withoutFragment(url: unknown): unknown {
    return typeof url === "string" ? url.replace(/#.*$/, "") : url;
}

export function initSentry(app: App): void {
    const dsn = import.meta.env.VITE_SENTRY_DSN;

    if (!dsn) {
        return;
    }

    Sentry.init({
        app,
        dsn,
        release: import.meta.env.VITE_SENTRY_RELEASE,
        ...(import.meta.env.VITE_SENTRY_SEND_DEFAULT_PII === "true"
            ? {}
            : { dataCollection: restrictedDataCollection }),
        environment: import.meta.env.VITE_SENTRY_ENVIRONMENT || import.meta.env.MODE,
        beforeSend(event) {
            if (event.request?.url != null) {
                event.request.url = String(withoutFragment(event.request.url));
            }
            return scrubEvent(event);
        },
        beforeBreadcrumb(breadcrumb) {
            for (const key of ["from", "to", "url"]) {
                if (breadcrumb.data?.[key] != null) {
                    breadcrumb.data[key] = withoutFragment(breadcrumb.data[key]);
                }
            }
            return breadcrumb;
        },
        ignoreErrors: [
            // Facebook/Meta in-app browser injects scripts (e.g. sendDataToNative) that
            // assume window.webkit.messageHandlers exists outside a native WKWebView bridge.
            /window\.webkit\.messageHandlers/,
            // Facebook/Meta Android IAB (navigation_performance_logger_android) calls Java
            // bridge methods (postMessage, enableDidUserTypeOnKeyboardLogging, etc.) after
            // the WebView is torn down — typically on beforeunload during navigation away.
            /Java object is gone/,
        ],
    });
}
