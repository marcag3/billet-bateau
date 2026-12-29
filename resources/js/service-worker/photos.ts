/** Only a limit keeps the store from growing: the photo that another one replaced stays in it. */
export const MAX_PHOTOS = 100;

/**
 * The browser hides from us an image of another origin that a page asks for: a photo and an error look the same. So we
 * ask for it with CORS, past the cache of the browser, which may hold the answer to a page.
 */
async function fetchReadablePhoto(url: string): Promise<Response | null> {
    try {
        return await fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store' });
    } catch {
        return null;
    }
}

function isPhoto(answer: Response): boolean {
    return answer.status === 200 && (answer.headers.get('Content-Type') ?? '').startsWith('image/');
}

async function store(photos: Cache, url: string, photo: Response): Promise<void> {
    try {
        await photos.put(url, photo);
        const stored = await photos.keys();
        await Promise.all(stored.slice(0, -MAX_PHOTOS).map((oldest) => photos.delete(oldest)));
    } catch {
        // No room on the device: the photo still shows with a network.
    }
}

/**
 * Prefers the photo stored on the device: its address changes with its content.
 *
 * @param request
 * @param photos
 * @param waitUntil keeps the worker alive while the photo is stored
 */
export async function respondWithPhoto(
    request: Request,
    photos: Cache,
    waitUntil: (storing: Promise<void>) => void,
): Promise<Response> {
    const stored = await photos.match(request.url, { ignoreVary: true });
    if (stored !== undefined) {
        return stored;
    }

    const answer = await fetchReadablePhoto(request.url);
    if (answer === null) {
        return fetch(request);
    }

    if (isPhoto(answer)) {
        waitUntil(store(photos, request.url, answer.clone()));
    }

    return answer;
}
