import type { App } from "vue";
import * as Sentry from "@sentry/vue";
import { addDebugImages } from "./sentry-debug-images";
import { fetchFromServer } from "./services/http.client";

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

/** Its scheme and host, without the user that may precede the host, then the rest. */
const ADDRESS = /\b((?:https?|wss?):\/\/)(?:[^\s"<>/?#@]*@)?([^\s"<>/?#]+)([/?#][^\s"<>]*)?/gi;

/** Also matches in an address that is itself a parameter of another one (`?redirect=%2F…%3Ftoken%3D…`). */
const QUERY_PARAMETER = /((?:^|[?&]|%3F|%26)[\w.~%[\]-]+?(?:=|%3D))[^&#\s"<>]+/gi;

/**
 * Keeps of an address what is known to be harmless: the path of a page or a script of the app, and the host of any
 * other server, whose path names a file of the storage. What follows the `#` holds the token of an emailed link.
 */
function withoutPrivateParts(_address: string, scheme: string, host: string, rest = ""): string {
    const origin = scheme + host;

    if (origin === window.location.origin) {
        return origin + rest.replace(/#.*$/, "");
    }

    return rest.length > 1 ? `${origin}/${FILTERED}` : origin + rest;
}

/**
 * Links sent by email carry their token in the path or in the parameters, uploads carry their signature, and the SDK
 * copies addresses in many places: request, referrer, breadcrumbs, messages, stack frames. The names of the
 * parameters stay, never their values.
 */
function withoutSecrets(value: unknown): unknown {
    if (typeof value === "string") {
        return value
            .replace(ADDRESS, withoutPrivateParts)
            .replace(QUERY_PARAMETER, `$1${FILTERED}`)
            .replace(TOKEN, FILTERED);
    }

    if (Array.isArray(value)) {
        return value.map(withoutSecrets);
    }

    if (value !== null && typeof value === "object") {
        return Object.fromEntries(
            Object.entries(value).map(([key, item]) => [key, withoutSecrets(item)]),
        );
    }

    return value;
}

/** The SDK never sends its metadata, which hold live and circular objects. */
function scrubEvent(event: Sentry.ErrorEvent): Sentry.ErrorEvent {
    const { sdkProcessingMetadata, ...sent } = event;

    return { ...(withoutSecrets(sent) as Sentry.ErrorEvent), sdkProcessingMetadata };
}

/** What a screen reader says of a control, such as « Embarquer Marie Tremblay ». */
const WORDED_ATTRIBUTES = ["aria-label", "title", "alt"];

/**
 * By default, the SDK adds the props of the component that failed and the labels of the last controls used. Both name
 * guests, and an error can stay on a shared device after the sign-out.
 */
const integrationsWithoutNames = [
    Sentry.vueIntegration({ attachProps: false }),
    Sentry.breadcrumbsIntegration({
        dom: { maskAttribute: (name, value) => (WORDED_ATTRIBUTES.includes(name) ? FILTERED : value) },
    }),
];

/**
 * An error is only on the device between two requests, and a network can hang until the app closes: short, for the app
 * that closes during a request loses it.
 */
const SEND_TIMEOUT_MS = 5_000;

const makeImpatientTransport: typeof Sentry.makeFetchTransport = (options) =>
    Sentry.makeFetchTransport(options, (url, init) =>
        fetchFromServer(String(url), { ...init, isSessionless: true, signal: AbortSignal.timeout(SEND_TIMEOUT_MS) }),
    );

/**
 * Keeps on the device the errors that did not reach Sentry, already scrubbed: the first 30, until they leave. A session
 * says nothing about an error, and would take its place.
 */
const keepErrorsOffline: ReturnType<typeof Sentry.makeBrowserOfflineTransport> = (options) =>
    Sentry.makeBrowserOfflineTransport(makeImpatientTransport)({
        ...options,
        flushAtStartup: true,
        shouldStore: ([, items]) => (items as [{ type?: string }, unknown][]).some(([{ type }]) => type === "event"),
    });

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
        beforeSend: (event) => addDebugImages(scrubEvent(event)),
        integrations: integrationsWithoutNames,
        transport: keepErrorsOffline,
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
