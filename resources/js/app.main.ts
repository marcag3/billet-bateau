import { createApp } from "vue";
import { createPinia } from "pinia";
import { configure } from "vee-validate";
import { Quasar } from "quasar";
import "@quasar/extras/material-icons/material-icons.css";
import "@quasar/quasar-ui-qcalendar/index.min.css";
import { QCalendarDay, QCalendarMonth } from "@quasar/quasar-ui-qcalendar";
import "leaflet/dist/leaflet.css";
import "quasar/src/css/index.sass";
import "../css/tokens.css";
import "../css/app.css";
import AppLayout from "./layouts/AppLayout.vue";
import router from "./router";
import { quasarOptions } from "./quasar.options";
import { recordSessionChangeAfterReturn } from "./store/auth-marker";
import { useAuthStore } from "./store/auth.store";
import { watchOtherTabsSession } from "./store/other-tabs-session.watcher";
import { watchSessionLimit } from "./store/session-limit.watcher";
import { bootstrapDomainModels } from "./models/model.registry";
import { i18n, syncQuasarLanguageWithI18n } from "./utilities/i18n";
import { keepFocus } from "./utilities/focus-keeper";
import { APP_AUTH_EXPIRED_EVENT } from "./utilities/events";
import { nameRequestsWith } from "./services/http.client";
import { initSentry } from "./sentry";
import {
    registerLazyChunkReloadHandlers,
    watchAuthenticatedServiceWorkerRegistration,
} from "./pwa";

registerLazyChunkReloadHandlers(router);
keepFocus(router);

// Vee-validate: single global policy for all forms (override per `useForm` if needed).
configure({
    validateOnBlur: true,
    validateOnChange: false,
    validateOnInput: false,
    validateOnModelUpdate: true,
});

const app = createApp(AppLayout);

initSentry(app);

const pinia = createPinia();

app.use(pinia);

// Before the router, which starts the session: another tab may sign out meanwhile.
const authStore = useAuthStore(pinia);
watchOtherTabsSession(authStore);
nameRequestsWith(() => authStore.localUserId());
recordSessionChangeAfterReturn();

app.use(router);
app.use(Quasar, quasarOptions);
app.component("QCalendarDay", QCalendarDay);
app.component("QCalendarMonth", QCalendarMonth);
app.use(i18n);

await syncQuasarLanguageWithI18n();

window.addEventListener(APP_AUTH_EXPIRED_EVENT, () => {
    void authStore.followRefusal();
});

window.addEventListener("online", () => {
    void authStore.revalidateAfterReconnect();
});

await authStore.initialize();

watchAuthenticatedServiceWorkerRegistration(authStore);

app.mount("#app-root");

watchSessionLimit(authStore);

if (authStore.canAccessProtectedRoute()) {
    void bootstrapDomainModels();
}
