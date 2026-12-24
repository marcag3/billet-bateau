import { mount } from "@vue/test-utils";
import { Quasar } from "quasar";
import { describe, expect, it } from "vitest";

import AppBootstrapGate from "../../components/ui/AppBootstrapGate.vue";
import { quasarOptions } from "../../quasar.options";
import { i18n } from "../../utilities/i18n";

function mountGate(props: { ready?: boolean; failed?: boolean }) {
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

    it("shows the content once ready", () => {
        expect(mountGate({ ready: true, failed: true }).text()).toBe("Content");
    });
});
