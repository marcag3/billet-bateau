import { beforeEach, describe, expect, it, vi } from "vitest";
import { APP_PAGE_HEADER, STAFF_PAGE } from "../../pwa/constants";
import { IMAGE_ORIGINS_HEADER } from "../../service-worker/app-shell";
import { MAX_PHOTOS } from "../../service-worker/photos";

type Plugin = {
    cacheWillUpdate: (options: { response: Response }) => Promise<Response | null>;
};

const ORIGIN = "https://app.example";
const PHOTOS = "https://photos.example";
const PHOTO = `${PHOTOS}/uploads/one.png`;

const addPlugins = vi.hoisted(() => vi.fn<(plugins: Plugin[]) => void>());
vi.mock("workbox-core", () => ({ clientsClaim: vi.fn() }));
vi.mock("workbox-precaching", () => ({
    addPlugins,
    cleanupOutdatedCaches: vi.fn(),
    precacheAndRoute: vi.fn(),
}));

/** Refuses what the browser refuses, and gives copies: an answer can only be read once. */
class FakeCache {
    readonly entries = new Map<string, Response>();

    async match(request: Request | string) {
        return this.entries.get(this.keyOf(request))?.clone();
    }

    async put(request: Request | string, response: Response) {
        if (response.bodyUsed) {
            throw new TypeError("Response body is already used");
        }
        this.entries.set(this.keyOf(request), response);
    }

    async keys() {
        return [...this.entries.keys()].map((url) => new Request(url));
    }

    async delete(request: Request | string) {
        return this.entries.delete(this.keyOf(request));
    }

    private keyOf(request: Request | string): string {
        return new URL(typeof request === "string" ? request : request.url, ORIGIN).href;
    }
}

const stores = new Map<string, FakeCache>();
const fetchMock = vi.fn<(request: Request | string, init?: RequestInit) => Promise<Response>>();
let listeners: Map<string, (event: object) => void>;

const appPage = (body = "app") =>
    new Response(body, {
        headers: { [APP_PAGE_HEADER]: STAFF_PAGE, [IMAGE_ORIGINS_HEADER]: PHOTOS },
    });
const wifiPage = () =>
    new Response("Wi-Fi", { headers: { "Content-Type": "text/html; charset=utf-8" } });
const photo = (body = "photo") =>
    new Response(body, { headers: { "Content-Type": "image/png" } });
/** What the browser gives for a photo of another origin that is not asked with CORS. */
const opaque = () =>
    Object.defineProperties(new Response("photo"), {
        status: { value: 0 },
        ok: { value: false },
        type: { value: "opaque" },
    });
const noNetwork = () => Promise.reject(new TypeError("Failed to fetch"));

/** Starts the script, like the browser does whenever it has stopped it: only what is in the caches remains. */
async function startWorker(): Promise<void> {
    listeners = new Map();
    vi.resetModules();
    vi.stubGlobal("self", {
        addEventListener: (type: string, listener: (event: object) => void) =>
            listeners.set(type, listener),
        location: new URL(ORIGIN),
        registration: { scope: `${ORIGIN}/app/` },
        skipWaiting: vi.fn(),
    });
    await import("../../service-worker/app-sw");
}

async function dispatch(type: string, event: object = {}): Promise<Response | undefined> {
    const pending: Promise<unknown>[] = [];
    let answer: Promise<Response> | undefined;
    listeners.get(type)?.({
        ...event,
        waitUntil: (promise: Promise<unknown>) => pending.push(promise),
        respondWith: (promise: Promise<Response>) => {
            answer = promise;
        },
    });
    const response = await answer;
    await Promise.all(pending);

    return response;
}

const open = (path: string) =>
    dispatch("fetch", {
        request: { url: `${ORIGIN}${path}`, method: "GET", mode: "navigate", destination: "document" },
    });
const showImage = (url: string) =>
    dispatch("fetch", {
        request: { url, method: "GET", mode: "no-cors", destination: "image" },
    });

async function install(page = appPage()): Promise<void> {
    await startWorker();
    fetchMock.mockResolvedValue(page);
    await dispatch("install");
    await dispatch("activate");
}

beforeEach(() => {
    stores.clear();
    fetchMock.mockReset();
    addPlugins.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("caches", {
        open: async (name: string) => {
            const store = stores.get(name) ?? new FakeCache();
            stores.set(name, store);

            return store;
        },
        keys: async () => [...stores.keys()],
        delete: async (name: string) => stores.delete(name),
    });
});

describe("the page of the app on the device", () => {
    it("opens without network", async () => {
        await install();
        fetchMock.mockImplementation(noNetwork);

        expect(await (await open("/app/programs"))?.text()).toBe("app");
    });

    it.each([
        ["the login page of a Wi-Fi", wifiPage],
        ["a page of the public site", () => new Response("public", { headers: { [APP_PAGE_HEADER]: "public" } })],
    ["an error of the server", () => new Response("bug", { status: 500, headers: { [APP_PAGE_HEADER]: STAFF_PAGE } })],
    ])("is not %s: the installation fails, and the version before stays", async (_name, answer) => {
        await startWorker();
        fetchMock.mockResolvedValue(answer());

        await expect(dispatch("install")).rejects.toThrow("/app/");
        expect([...stores.values()].flatMap((store) => [...store.entries])).toEqual([]);
    });

    it("stays the one of the installation, which has its scripts, whatever answers later", async () => {
        await install(appPage("this version"));

        fetchMock.mockResolvedValueOnce(wifiPage());
        expect(await (await open("/app/programs"))?.text()).toBe("Wi-Fi");
        fetchMock.mockResolvedValueOnce(appPage("next version"));
        expect(await (await open("/app/programs"))?.text()).toBe("next version");

        fetchMock.mockImplementation(noNetwork);
        expect(await (await open("/app/programs"))?.text()).toBe("this version");
    });

    it("can answer a page load after a redirect to the sign-in, which the browser refuses as it is", async () => {
        await install(Object.defineProperty(appPage(), "redirected", { value: true }));
        fetchMock.mockImplementation(noNetwork);

        expect((await open("/app/programs"))?.redirected).toBe(false);
    });
});

it.each([
    ["stores", "a script", () => new Response("", { headers: { "Content-Type": "text/javascript" } })],
    ["refuses", "the login page of a Wi-Fi in place of a script", wifiPage],
    ["refuses", "an error in place of a script", () => new Response("", { status: 404 })],
])("the installation %s %s", async (outcome, _name, answer) => {
    await startWorker();
    const [[plugin]] = addPlugins.mock.calls[0];

    expect((await plugin.cacheWillUpdate({ response: answer() })) !== null).toBe(outcome === "stores");
});

describe("a photo", () => {
    it("shows without network once seen, after the browser stopped the worker, and after an update", async () => {
        await install();
        fetchMock.mockImplementation(async (_request, init) => (init?.mode === "cors" ? photo() : opaque()));
        await showImage(PHOTO);

        await startWorker();
        fetchMock.mockImplementation(noNetwork);
        expect(await (await showImage(PHOTO))?.text()).toBe("photo");

        await install();
        fetchMock.mockImplementation(noNetwork);
        expect(await (await showImage(PHOTO))?.text()).toBe("photo");
    });

    it("shows, without being stored, when its storage does not allow the app to read it", async () => {
        await install();
        const shown = opaque();
        fetchMock.mockImplementation(async (_request, init) => (init?.mode === "cors" ? noNetwork() : shown));

        expect(await showImage(PHOTO)).toBe(shown);
        expect(stores.get("photos")?.entries.size).toBe(0);
    });

    it.each([
        ["the page of a Wi-Fi", wifiPage],
        ["an error", () => new Response("", { status: 404, headers: { "Content-Type": "image/png" } })],
    ])("is not %s", async (_name, answer) => {
        await install();
        fetchMock.mockResolvedValue(answer());

        await showImage(PHOTO);

        expect(stores.get("photos")?.entries.size).toBe(0);
    });

    it("is not the image of another site, such as a map", async () => {
        await install();
        fetchMock.mockResolvedValue(photo("tile"));

        await showImage("https://tile.example/1.png");

        expect(fetchMock).toHaveBeenLastCalledWith(expect.objectContaining({ url: "https://tile.example/1.png" }));
        expect(stores.get("photos")?.entries.size ?? 0).toBe(0);
    });

    it("takes the place of the oldest one when there are too many", async () => {
        await install();
        fetchMock.mockImplementation(async () => photo());

        for (let index = 0; index <= MAX_PHOTOS; index += 1) {
            await showImage(`${PHOTOS}/uploads/${index}.png`);
        }

        const urls = [...(stores.get("photos")?.entries.keys() ?? [])];
        expect(urls).toHaveLength(MAX_PHOTOS);
        expect(urls[0]).toBe(`${PHOTOS}/uploads/1.png`);
    });

    it("shows when the device has no room for it", async () => {
        await install();
        fetchMock.mockImplementation(async () => photo());
        vi.spyOn(FakeCache.prototype, "put").mockRejectedValueOnce(new DOMException("", "QuotaExceededError"));

        expect(await (await showImage(PHOTO))?.text()).toBe("photo");
    });
});

it("an update deletes what the versions before stored, except the photos and the scripts", async () => {
    for (const name of ["app-shell-old", "app-media-old", "app-meta-old", "shell-old", "photos", "workbox-precache-v2"]) {
        stores.set(name, new FakeCache());
    }

    await install();

    expect([...stores.keys()].sort()).toEqual(["photos", "shell-local", "workbox-precache-v2"]);
});
