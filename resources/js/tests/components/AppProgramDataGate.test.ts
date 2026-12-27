import { mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import { Quasar } from "quasar";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive, ref } from "vue";
import AppProgramDataGate from "../../components/molecules/AppProgramDataGate.vue";
import type { ProgramLoadState } from "../../powersync/program-load-state";
import type { SyncObstacle } from "../../powersync/sync-health";
import { quasarOptions } from "../../quasar.options";
import { i18n } from "../../utilities/i18n";

const obstacle = ref<SyncObstacle | null>(null);
const programLoadState = ref<ProgramLoadState>("missing");
const sync = reactive({
    isContentPending: true,
    contentLoadingTitleKey: "sync.syncingProgramScope",
    contentLoadingHintKey: "sync.syncingProgramScopeHint",
});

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
            plugins: [createPinia(), [Quasar, quasarOptions], i18n],
            stubs: { QPage: { template: "<main><slot /></main>" } },
        },
    });

describe("AppProgramDataGate", () => {
    beforeEach(() => {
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
});
