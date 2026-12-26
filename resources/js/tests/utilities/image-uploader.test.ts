import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadImageViaPresignedPut } from '../../utilities/image-uploader';

const signed = {
    url: 'https://storage.test/uploads/a.png?signature',
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, immutable' },
    object_key: 'uploads/a.png',
    object_url: 'https://media.test/uploads/a.png',
};

function serverAnswers(storageStatus: number) {
    const fetch = vi.fn(async (url: string, _init?: RequestInit) => {
        if (url.includes('csrf-cookie')) {
            return new Response(null, { status: 204 });
        }
        return url === '/api/presign'
            ? Response.json({ data: signed })
            : new Response(null, { status: storageStatus, headers: { etag: '"1"' } });
    });
    vi.stubGlobal('fetch', fetch);
    return (url: string) => fetch.mock.calls.find(([called]) => called === url)?.[1];
}

const image = new File(['12345'], 'a.png', { type: 'image/png' });

afterEach(() => vi.unstubAllGlobals());

describe('uploadImageViaPresignedPut', () => {
    it('announces the type and size of the file, then sends it with the signed headers', async () => {
        const requestTo = serverAnswers(200);

        const result = await uploadImageViaPresignedPut(image, '/api/presign');

        expect(JSON.parse(String(requestTo('/api/presign')?.body))).toEqual({ mime_type: 'image/png', size_bytes: 5 });
        const upload = requestTo(signed.url);
        expect(upload?.body).toBe(image);
        const headers = new Headers(upload?.headers);
        expect(headers.get('content-type')).toBe('image/png');
        expect(headers.get('cache-control')).toBe('public, immutable');
        expect(result).toMatchObject({ objectKey: 'uploads/a.png', mimeType: 'image/png', sizeBytes: 5 });
    });

    it('words a refusal of the storage for people', async () => {
        serverAnswers(403);

        await expect(uploadImageViaPresignedPut(image, '/api/presign')).rejects.toThrow(
            'The image could not be sent. Try again.',
        );
    });
});
