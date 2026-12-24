import { Dialog, Notify, type QuasarPluginOptions } from 'quasar';

/** Shared by both apps and by the page tests, so a page never finds a plugin missing in one of them. */
export const quasarOptions: Partial<QuasarPluginOptions> = {
    plugins: { Dialog, Notify },
};
