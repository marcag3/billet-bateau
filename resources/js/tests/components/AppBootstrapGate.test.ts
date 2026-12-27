import { mount } from "@vue/test-utils";
import { Quasar } from "quasar";
import { describe, expect, it, vi } from "vitest";

import AppBootstrapGate from "../../components/ui/AppBootstrapGate.vue";
import { quasarOptions } from "../../quasar.options";
import { i18n } from "../../utilities/i18n";

function mountGate(props: { ready?: boolean; failed?: boolean; needsReload?: boolean }) {
    return mount(AppBootstrapGate, {
        props: { loadingTitle: "Preparing", ...props },
        slots: { default: "Content" },
        global: { plugins: [[Quasar, quasarOptions], i18n] },
    });
}

describe("AppBootstrapGate", () => {
    it("replaces the loading with an error when the start failed", async () => {
        const wrapper = mountGate({ failed: false });
        expect(wrapper.text()).toBe("Preparing");

        await wrapper.setProps({ failed: true });

        expect(wrapper.get('[role="alert"]').text()).toContain(
            "The app could not open the data on this device.",
        );
        expect(wrapper.text()).not.toContain("Preparing");
    });

    it("offers a reload once a retry has failed", async () => {
        const wrapper = mountGate({ failed: true });
        const labels = () =>
            wrapper.findAll("button").map((button) => button.text());
        expect(labels()).toEqual(["Try again"]);

        await wrapper.get("button").trigger("click");
        await wrapper.setProps({ failed: false });
        expect(wrapper.text()).toBe("Preparing");
        await wrapper.setProps({ failed: true });

        expect(wrapper.emitted("retry")).toHaveLength(1);
        expect(labels()).toEqual(["Reload", "Try again"]);
    });

    it("offers only a reload when a script is missing: a retry would ask for the same one", async () => {
        const reload = vi.fn();
        vi.stubGlobal("location", { reload });
        const wrapper = mountGate({ failed: true, needsReload: true });

        expect(wrapper.text()).toContain("A part of the app is missing");
        expect(wrapper.text()).toContain("Do not clear the browser data");
        expect(wrapper.findAll("button").map((button) => button.text())).toEqual(["Reload"]);
        await wrapper.get("button").trigger("click");
        vi.unstubAllGlobals();

        expect(reload).toHaveBeenCalledOnce();
    });

    it("shows the content once ready", () => {
        expect(mountGate({ ready: true, failed: true }).text()).toBe("Content");
    });
});
