/**
 * The server puts it on its pages: `staff` on the page of the staff app, `public` on those of the public site. Nothing
 * else has it, such as an error or the login page of a Wi-Fi.
 */
export const APP_PAGE_HEADER = "X-App-Page";
export const STAFF_PAGE = "staff";

export const APP_SERVICE_WORKER_SCRIPT_URL = "/build/app-sw.js";
export const APP_SERVICE_WORKER_SCOPE = "/app/";

/**
 * A web worker is controlled by the scope of its own script, not by the page that starts it. Without this
 * second registration, the PowerSync worker and its WASM come from the HTTP cache, which the browser may empty.
 */
export const WORKER_ASSETS_SCOPE = "/build/";
