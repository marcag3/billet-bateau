import { mount } from '@vue/test-utils';
import { QLayout, QPageContainer, Quasar } from 'quasar';
import { h, type Component, type SetupContext } from 'vue';
import { createI18n } from 'vue-i18n';
import type { Router } from 'vue-router';
import { quasarOptions } from '../../quasar.options';
import en from '../../utilities/locales/en';
import fr from '../../utilities/locales/fr';

type MountPageOptions = {
    locale?: 'en' | 'fr';
    /** Without one, the links are stubs, and the test mocks what the page takes from `vue-router`. */
    router?: Router;
    stubs?: Record<string, boolean | Component>;
    /** Of the page. `setProps()` of the result changes them. */
    props?: Record<string, unknown>;
};

/** A page as the app shows it: in a layout, on the document, with Quasar and the texts of the app. `setup.ts` gives the stores. */
export function mountPage(page: Component, { locale = 'fr', router, stubs = {}, props }: MountPageOptions = {}) {
    const Layout = (_props: object, { attrs }: SetupContext) => h(QLayout, () => h(QPageContainer, () => h(page, attrs)));

    return mount(Object.assign(Layout, { inheritAttrs: false }), {
        attachTo: document.body,
        attrs: props,
        global: {
            plugins: [
                [Quasar, quasarOptions],
                createI18n({ legacy: false, locale, messages: { en, fr } }),
                ...(router ? [router] : []),
            ],
            stubs: { ...(!router && { RouterLink: true }), ...stubs },
        },
    });
}
