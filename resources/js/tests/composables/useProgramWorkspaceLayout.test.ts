import { describe, test, expect, vi, afterEach, beforeEach } from "vitest";
import { effectScope, reactive, ref, nextTick, type EffectScope } from "vue";
import { powerSyncContext } from "../mocks/powersync-context";

// Fresh router fns for each test — created inside mock factories
let currentRouterReplace = vi.fn();
let currentRouterPush = vi.fn();

type MockMatchedRecord = {
    meta: {
        requiresSelectedProgram?: boolean;
        programContext?: "edit" | "control";
    };
};

const mockRoute = reactive({
    params: { programId: "test-program-123" },
    matched: [
        {
            meta: {
                requiresSelectedProgram: true,
                programContext: "edit",
            },
        },
    ] as MockMatchedRecord[],
    fullPath: "/programs/test-program-123/edit-context/boats",
    name: "boats.list" as string | null,
    query: {} as Record<string, unknown>,
});

vi.mock("vue-router", () => ({
    useRouter: () => ({
        get replace() {
            return currentRouterReplace;
        },
        get push() {
            return currentRouterPush;
        },
    }),
    useRoute: () => mockRoute,
    createRouter: vi.fn(),
    createWebHistory: vi.fn(),
}));

const mockProgramsData = ref<unknown[]>([]);
const mockProgramsStatus = ref<string>("disabled");
const hasBootstrappedCollection = ref(true);
const initialUserScopeSyncComplete = ref(true);

vi.mock("@tanstack/vue-db", () => ({
    useLiveQuery: () => ({
        data: mockProgramsData,
        status: mockProgramsStatus,
    }),
}));

vi.mock("quasar", async (importOriginal) => ({
    ...(await importOriginal<typeof import("quasar")>()),
    useQuasar: () => ({ screen: { lt: { md: false } } }),
}));

vi.mock("../../powersync/app-powersync.runtime", () => ({
    getAppPowerSyncContext: () => powerSyncContext({
        collections: {
            programs: ref(null),
        },
        hasBootstrappedCollection,
        initialUserScopeSyncComplete,
        persistenceUnavailable: ref(false),
        isStartScriptMissing: ref(false),
    }),
}));

import { useProgramWorkspaceLayout } from "../../composables/useProgramWorkspaceLayout";

/** The layout of a test stops with it: its watchers would go on in the next one. */
let layout: EffectScope;

beforeEach(() => {
    layout = effectScope();
});

afterEach(() => {
    layout.stop();
});

function callComposable() {
    return layout.run(() =>
        useProgramWorkspaceLayout({
            t: (key: string) => key,
            leftDrawerOpen: ref(false),
        }),
    )!;
}

describe("useProgramWorkspaceLayout redirect guard", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        currentRouterReplace = vi.fn();
        currentRouterPush = vi.fn();
        mockRoute.params = { programId: "test-program-123" };
        mockRoute.matched = [
            {
                meta: {
                    requiresSelectedProgram: true,
                    programContext: "edit",
                },
            },
        ] as MockMatchedRecord[];
        mockProgramsData.value = [];
        mockProgramsStatus.value = "disabled";
        hasBootstrappedCollection.value = true;
        initialUserScopeSyncComplete.value = true;
    });

    function getRouterReplace() {
        return currentRouterReplace;
    }

    test("does NOT redirect when status is disabled (before PowerSync bootstrap)", async () => {
        hasBootstrappedCollection.value = false;
        mockProgramsStatus.value = "disabled";
        mockProgramsData.value = [];

        callComposable();
        await nextTick();
        await nextTick();

        expect(getRouterReplace()).not.toHaveBeenCalled();
    });

    test("does NOT redirect when status is loading (PowerSync syncing)", async () => {
        mockProgramsStatus.value = "loading";
        mockProgramsData.value = [];

        callComposable();
        await nextTick();
        await nextTick();

        expect(getRouterReplace()).not.toHaveBeenCalled();
    });

    test("does NOT redirect when the list of programs could not load: nobody knows that the program is gone", async () => {
        mockProgramsStatus.value = "error";

        callComposable();
        await nextTick();
        await nextTick();

        expect(getRouterReplace()).not.toHaveBeenCalled();
    });

    test("does NOT redirect while the list of programs loads, even if rows look incomplete", async () => {
        mockProgramsStatus.value = "loading";
        mockProgramsData.value = [
            {
                id: "other-program-456",
                name: "Other Program",
                end_date: "2099-01-01",
            },
        ];

        callComposable();
        await nextTick();
        await nextTick();

        expect(getRouterReplace()).not.toHaveBeenCalled();
    });

    test("does NOT redirect when status is ready and program IS in the list", async () => {
        mockProgramsStatus.value = "ready";
        mockProgramsData.value = [
            { id: "test-program-123", name: "My Program", end_date: "2099-01-01" },
        ];

        callComposable();
        await nextTick();
        await nextTick();

        expect(getRouterReplace()).not.toHaveBeenCalled();
    });

    test("does NOT redirect when program is archived (still accessible)", async () => {
        mockProgramsStatus.value = "ready";
        mockRoute.params = { programId: "test-program-123" };
        mockProgramsData.value = [
            { id: "test-program-123", name: "Archived", end_date: "2000-01-01" },
        ];

        callComposable();
        await nextTick();
        await nextTick();

        expect(getRouterReplace()).not.toHaveBeenCalled();
    });

    test("matches program id case-insensitively", async () => {
        mockProgramsStatus.value = "ready";
        mockRoute.params = { programId: "test-program-abc" };
        mockProgramsData.value = [
            { id: "TEST-PROGRAM-ABC", name: "My Program", end_date: "2099-01-01" },
        ];

        callComposable();
        await nextTick();
        await nextTick();

        expect(getRouterReplace()).not.toHaveBeenCalled();
    });

    test("REDIRECTS when status is ready and program is NOT in the list", async () => {
        mockProgramsStatus.value = "ready";
        mockProgramsData.value = [
            {
                id: "other-program-456",
                name: "Other Program",
                end_date: "2099-01-01",
            },
        ];

        callComposable();
        await nextTick();
        await nextTick();

        expect(getRouterReplace()).toHaveBeenCalledWith({
            name: "programs.list",
        });
    });

    test.each([
        { list: "is empty", rows: [] },
        { list: "only holds a program created here", rows: [{ id: "created-here", name: "Created here" }] },
    ])("stays on the link of a program while the list from the server has not arrived, when it $list", async ({ rows }) => {
        initialUserScopeSyncComplete.value = false;
        mockProgramsStatus.value = "ready";
        mockProgramsData.value = rows;

        callComposable();
        await nextTick();
        expect(getRouterReplace()).not.toHaveBeenCalled();

        initialUserScopeSyncComplete.value = true;
        await nextTick();
        expect(getRouterReplace()).toHaveBeenCalledWith({ name: "programs.list" });
    });
});

describe("useProgramWorkspaceLayout context switcher", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        currentRouterReplace = vi.fn();
        currentRouterPush = vi.fn();
        mockRoute.params = { programId: "test-program-123" };
        mockRoute.matched = [
            {
                meta: {
                    requiresSelectedProgram: true,
                    programContext: "edit",
                },
            },
        ] as MockMatchedRecord[];
        mockProgramsData.value = [];
    });

    test("exposes the context options in stable order", () => {
        const { contextSwitcherOptions } = callComposable();
        expect(contextSwitcherOptions.value.map((o) => o.value)).toEqual([
            "edit",
            "control",
        ]);
        expect(contextSwitcherOptions.value.map((o) => o.icon)).toEqual([
            "edit",
            "dashboard",
        ]);
    });

    test("onSwitchContext pushes context home route with current programId", async () => {
        const { onSwitchContext } = callComposable();
        onSwitchContext("control");
        await nextTick();

        expect(currentRouterPush).toHaveBeenCalledWith({
            name: "programs.control",
            params: { programId: "test-program-123" },
        });
    });

    test("onSwitchContext does nothing when already on that context", () => {
        const { onSwitchContext } = callComposable();
        onSwitchContext("edit");
        expect(currentRouterPush).not.toHaveBeenCalled();
    });

    test("onSwitchContext ignores unknown context values", () => {
        const { onSwitchContext } = callComposable();
        onSwitchContext("not-a-context");
        expect(currentRouterPush).not.toHaveBeenCalled();
    });

    test("currentContext resolves from matched meta (deepest wins)", () => {
        mockRoute.matched = [
            { meta: { requiresSelectedProgram: true, programContext: "edit" } },
            { meta: { requiresSelectedProgram: true, programContext: "control" } },
        ] as MockMatchedRecord[];
        const { currentContext } = callComposable();
        expect(currentContext.value).toBe("control");
    });

    test("never shows the program id while the program is loading", () => {
        mockRoute.matched = [
            { meta: { requiresSelectedProgram: true } },
        ] as MockMatchedRecord[];
        const { workspaceProgramName, currentContextLabel } = callComposable();
        expect(workspaceProgramName.value).toBe("common.program");
        expect(currentContextLabel.value).toBe("common.program");

        mockProgramsData.value = [{ id: "test-program-123", name: "My Program" }];
        expect(workspaceProgramName.value).toBe("My Program");
        expect(currentContextLabel.value).toBe("My Program");
    });
});
