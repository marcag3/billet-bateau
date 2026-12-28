import { ref, shallowRef } from 'vue';
import type { AppPowerSyncContext } from '../../powersync/runtime.context';
import { localCollection } from './local-collection';

type GivenContext = Partial<Record<keyof AppPowerSyncContext, unknown>>;

/** The defaults of each object that a test gave. They stay the same, so that a component and its test share the refs. */
const defaultsByGiven = new WeakMap<object, Record<string, unknown>>();

/** What the test put in this object, now or later, then the defaults for what is missing. A `null` stays. */
function complete(given: object, createDefault: (name: string) => unknown): object {
    const defaults = defaultsByGiven.get(given) ?? {};
    defaultsByGiven.set(given, defaults);

    return new Proxy(given, {
        get: (target, name) => {
            const value: unknown = Reflect.get(target, name);

            return value === undefined && typeof name === 'string' ? (defaults[name] ??= createDefault(name)) : value;
        },
    });
}

/** An app that started, with an open database. */
const STARTED_APP: Record<string, () => unknown> = {
    collections: () => ({}),
    activeProgramIdRef: () => ref(''),
    isLoading: () => ref(false),
    errorMessage: () => ref(''),
    failedLists: () => shallowRef(new Set()),
    programsDeserializationError: () => ref(null),
    hasBootstrappedCollection: () => ref(true),
    initialUserScopeSyncComplete: () => ref(true),
    persistenceUnavailable: () => ref(false),
    isStartScriptMissing: () => ref(false),
    powerSyncDbRef: () => shallowRef({}),
    currentUserIdRef: () => ref(''),
    outboxPendingCount: () => ref(0),
} satisfies Partial<Record<keyof AppPowerSyncContext, () => unknown>>;

/**
 * What `getAppPowerSyncContext()` gives in a test: the values that the test chose, else those of a started app whose
 * collections are empty. When the app reads something new in the context, add it to `STARTED_APP`.
 *
 *     vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));
 */
export function powerSyncContext(given: GivenContext = {}): AppPowerSyncContext {
    const context = complete(given, (name) => STARTED_APP[name]?.()) as Record<string, unknown>;

    return new Proxy(context, {
        get: (target, name) =>
            name === 'collections'
                ? complete(target.collections as object, () => shallowRef(localCollection()))
                : Reflect.get(target, name),
    }) as unknown as AppPowerSyncContext;
}
