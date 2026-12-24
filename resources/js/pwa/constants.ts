export const APP_SERVICE_WORKER_SCRIPT_URL = "/build/app-sw.js";
export const APP_SERVICE_WORKER_SCOPE = "/app/";

/**
 * A web worker is controlled by the scope of its own script, not by the page that starts it. Without this
 * second registration, the PowerSync worker and its WASM come from the HTTP cache, which the browser may empty.
 */
export const WORKER_ASSETS_SCOPE = "/build/";
