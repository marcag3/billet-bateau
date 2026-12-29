import { flushPromises, mount } from "@vue/test-utils";
import { Quasar } from "quasar";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive, ref, shallowRef } from "vue";
import AppProgramDataGate from "../../components/molecules/AppProgramDataGate.vue";
import { createdProgramIds } from "../../powersync/created-programs";
import { isDatabaseSilent } from "../../powersync/database-silence";
import type { ProgramLoadState } from "../../powersync/program-load-state";
import type { SyncObstacle } from "../../powersync/sync-health";
import { quasarOptions } from "../../quasar.options";
import { i18n } from "../../utilities/i18n";
import { loadingCollection, localCollection } from "../mocks/local-collection";
import { powerSyncContext } from "../mocks/powersync-context";

const obstacle = ref<SyncObstacle | null>(null);
const programLoadState = ref<ProgramLoadState>("missing");
const sync = reactive({
    isContentPending: true,
    contentLoadingTitleKey: "sync.syncingProgramScope",
    contentLoadingHintKey: "sync.syncingProgramScopeHint",
});

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock("../../powersync/app-powersync.runtime", () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));
vi.mock("vue-router", async (importOriginal) => ({
    ...(await importOriginal<typeof import("vue-router")>()),
    useRoute: () => ({ params: { programId: "new" } }),
}));
vi.mock("../../composables/useSyncReadiness", () => ({ useSyncReadiness: () => sync }));
vi.mock("../../composables/useSyncObstacle", () => ({ useSyncObstacle: () => obstacle }));
vi.mock("../../powersync/program-load-state", () => ({
    get programLoadState() {
        return programLoadState;
    },
}));

const mountGate = () =>
    mount(AppProgramDataGate, {
        slots: { default: "No trip yet" },
        global: {
            plugins: [[Quasar, quasarOptions], i18n],
            stubs: { QPage: { template: "<main><slot /></main>" } },
        },
    });

/** What the server gives to the creator of a program, once it has received it. */
const ownership = { id: "new.me", program_id: "new", user_id: "me", role: "owner" };

let memberships: ReturnType<typeof localCollection<typeof ownership>>;

describe("AppProgramDataGate", () => {
    beforeEach(() => {
        memberships = localCollection<typeof ownership>();
        mocks.context = {
            currentUserIdRef: ref("me"),
            collections: { program_user: shallowRef(memberships), programs: shallowRef(localCollection()) },
        };
        createdProgramIds.value = new Set();
        obstacle.value = null;
        programLoadState.value = "missing";
        sync.isContentPending = true;
    });

    it("shows a loading while the data can still arrive", () => {
        const text = mountGate().get('[role="status"]').text();

        expect(text).toContain("Loading program data");
        expect(text).not.toContain("No trip yet");
    });

    it("says that the program is not on the device without the network, then shows the page when it is", async () => {
        const wrapper = mountGate();
        obstacle.value = "network";
        await nextTick();

        expect(wrapper.get('[role="status"]').text()).toContain("not been loaded on this device yet");
        expect(wrapper.text()).toContain("internet connection");
        expect(wrapper.text()).not.toContain("No trip yet");

        sync.isContentPending = false;
        await nextTick();
        expect(wrapper.text()).toBe("No trip yet");
    });

    it("points to the sync status when something else than the network holds the data", () => {
        obstacle.value = "blocked";

        const text = mountGate().text();
        expect(text).toContain("not been loaded on this device yet");
        expect(text).toContain("sync status");
    });

    it("does not say that the program is missing before the device has answered", () => {
        obstacle.value = "network";
        programLoadState.value = "checking";

        expect(mountGate().text()).not.toContain("not been loaded");
    });

    it("waits for the program itself: its timezone says which departures are of today", async () => {
        const { collection, finish } = loadingCollection([{ id: "new", timezone: "Europe/Paris" }]);
        Object.assign(mocks.context.collections as object, { programs: shallowRef(collection) });
        sync.isContentPending = false;
        const wrapper = mountGate();
        expect(wrapper.text()).not.toContain("No trip yet");

        finish();
        await flushPromises();
        expect(wrapper.text()).toBe("No trip yet");
    });

    it("does not load forever when the list of programs could not load: the layout says so", async () => {
        const { collection } = loadingCollection([{ id: "new" }]);
        Object.assign(mocks.context.collections as object, { programs: shallowRef(collection) });
        const failedLists = shallowRef<ReadonlySet<string>>(new Set(["trips"]));
        mocks.context.failedLists = failedLists;
        sync.isContentPending = false;
        const wrapper = mountGate();
        expect(wrapper.text()).toContain("Loading");

        failedLists.value = new Set(["programs"]);
        await nextTick();
        expect(wrapper.text()).toBe("");
    });

    it("does not say that data are coming while the local database is silent: another message does", async () => {
        const wrapper = mountGate();
        expect(wrapper.text()).toContain("Loading");

        isDatabaseSilent.value = true;
        await nextTick();
        expect(wrapper.text()).toBe("");

        isDatabaseSilent.value = false;
        await nextTick();
        expect(wrapper.text()).toContain("Loading");
    });

    it("waits until the upload queue is read: the program may have been created here", async () => {
        createdProgramIds.value = null;
        obstacle.value = "network";
        const wrapper = mountGate();
        expect(wrapper.text()).not.toContain("not been loaded");

        sync.isContentPending = false;
        await nextTick();
        expect(wrapper.text()).not.toContain("No trip yet");

        createdProgramIds.value = new Set();
        await nextTick();
        expect(wrapper.text()).toBe("No trip yet");
    });

    describe("for a program created on this device", () => {
        beforeEach(() => {
            createdProgramIds.value = new Set(["new"]);
        });

        it.each([
            { page: "the panel, whose data are not here", isContentPending: true },
            { page: "the form, which only needs the list of programs", isContentPending: false },
        ])("says offline that it opens when the network is back: $page", async ({ isContentPending }) => {
            obstacle.value = "network";
            sync.isContentPending = isContentPending;

            const text = mountGate().get('[role="status"]').text();
            expect(text).toContain("just created on this device");
            expect(text).toContain("will open here as soon as the network is back");
            expect(text).not.toContain("not been loaded");
        });

        it("opens by itself once the server has received it, and never says that it is not loaded", async () => {
            obstacle.value = "network";
            const wrapper = mountGate();

            // The network is back, then the server answers, then the data arrive.
            obstacle.value = null;
            await nextTick();
            expect(wrapper.text()).toContain("Sending the new program");

            memberships.insert(ownership);
            await flushPromises();
            expect(wrapper.text()).not.toContain("No trip yet");
            obstacle.value = "network";
            await nextTick();
            expect(wrapper.text()).toContain("just created on this device");

            sync.isContentPending = false;
            await nextTick();
            expect(wrapper.text()).toBe("No trip yet");
        });

        it("does not promise that the network is enough when the server fails", () => {
            obstacle.value = "blocked";

            const text = mountGate().text();
            expect(text).toContain("cannot open yet");
            expect(text).toContain("sync status");
            expect(text).not.toContain("network");
        });

        it("asks to sign in again when the session has expired", () => {
            obstacle.value = "session";

            const text = mountGate().text();
            expect(text).toContain("Sign in again to send it");
            expect(text).not.toContain("network");
        });

        it("keeps the usual text for another program", () => {
            obstacle.value = "network";
            createdProgramIds.value = new Set(["another"]);

            expect(mountGate().text()).toContain("not been loaded on this device yet");
        });
    });
});
