import { fetchFromServer, requestJson } from '../services/http.client';
import { translate } from './i18n';
import { UserFacingError } from './user-facing-error';

type PresignResponse = {
    url: string;
    headers: Record<string, string>;
    object_key: string;
    object_url?: string;
};

export type ImageDirectUploadResult = {
    /** Public URL from presign `object_url` (aligned with server `Program::mediaUrlFromKey`). */
    publicUrl: string;
    objectKey: string;
    mimeType: string;
    sizeBytes: number;
    etag: string | null;
};

function normalizeMimeType(file: File): string {
    const raw = String(file.type ?? '').trim();
    if (raw.length > 0) {
        return raw;
    }

    const name = file.name.toLowerCase();
    if (name.endsWith('.png')) {
        return 'image/png';
    }
    if (name.endsWith('.webp')) {
        return 'image/webp';
    }

    return 'image/jpeg';
}

/**
 * Why the storage refused, for us: the HTTP code, and the short code of its XML answer. The rest of the answer, like
 * the address of the request, can name the object and hold its signature.
 */
async function storageRefusal(response: Response): Promise<Error> {
    const body = await response.text().catch(() => '');
    const code = /<Code>(\w{1,40})<\/Code>/.exec(body)?.[1];

    return new Error(`The storage refused the image: HTTP ${response.status}${code ? ` ${code}` : ''}`);
}

/**
 * Presign → PUT to object storage (no finalize).
 */
export async function uploadImageViaPresignedPut(
    file: File,
    presignUrl: string,
): Promise<ImageDirectUploadResult> {
    const mimeType = normalizeMimeType(file);

    const presignPayload = await requestJson(presignUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mime_type: mimeType, size_bytes: file.size }),
        withCsrf: true,
    });

    const envelope = presignPayload as { data?: unknown };
    const data = envelope.data as PresignResponse | undefined;
    if (data == null || typeof data.url !== 'string' || typeof data.object_key !== 'string') {
        throw new Error('Invalid presign response.');
    }

    const putHeaders = new Headers();
    const signed = data.headers ?? {};
    for (const [key, value] of Object.entries(signed)) {
        if (typeof value === 'string' && value.length > 0) {
            putHeaders.set(key, value);
        }
    }

    const putResponse = await fetchFromServer(data.url, {
        isSessionless: true,
        method: 'PUT',
        headers: putHeaders,
        body: file,
    });

    if (!putResponse.ok) {
        throw new UserFacingError(translate('imageUploadField.uploadFailed'), {
            cause: await storageRefusal(putResponse),
        });
    }

    const etag = putResponse.headers.get('etag');

    const publicUrl =
        typeof data.object_url === 'string' && data.object_url.length > 0 ? data.object_url : '';

    return {
        publicUrl,
        objectKey: data.object_key,
        mimeType,
        sizeBytes: file.size,
        etag,
    };
}
