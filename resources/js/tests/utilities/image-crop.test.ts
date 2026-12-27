import { describe, expect, it, vi } from 'vitest';
import {
    clampCoverPan,
    computeCoverBaseScale,
    exportCroppedFileFromSelection,
    fitCropToSurface,
    normalizeOutputMimeType,
    type ImageCropRect,
} from '../../utilities/image-crop';

describe('image-crop utilities', () => {
    it('uses a cover scale so the crop window is filled initially', () => {
        expect(computeCoverBaseScale(800, 400, 300, 300)).toBe(0.75);
        expect(computeCoverBaseScale(800, 800, 300, 300)).toBeCloseTo(0.375, 5);
    });

    it('clamps pan so the image always covers the selection', () => {
        const selection = { x: 50, y: 50, width: 300, height: 300 };

        expect(
            clampCoverPan({ x: 80, y: 50, width: 400, height: 400 }, selection),
        ).toEqual({ x: 50, y: 50 });
        expect(
            clampCoverPan({ x: 0, y: 90, width: 400, height: 400 }, selection),
        ).toEqual({ x: 0, y: 50 });
        expect(
            clampCoverPan({ x: -60, y: 50, width: 400, height: 400 }, selection),
        ).toEqual({ x: -50, y: 50 });
    });

    it('normalizes supported mime types', () => {
        expect(normalizeOutputMimeType('image/png')).toBe('image/png');
        expect(normalizeOutputMimeType('image/x-png')).toBe('image/png');
        expect(normalizeOutputMimeType('image/webp')).toBe('image/webp');
        expect(normalizeOutputMimeType('image/jpeg')).toBe('image/jpeg');
        expect(normalizeOutputMimeType('application/octet-stream')).toBe('image/jpeg');
    });

    it('gives the file the type that the browser really encoded', async () => {
        // Safari has no WebP encoder, and answers with a PNG.
        const toBlob = (callback: BlobCallback) => callback(new Blob(['x'], { type: 'image/png' }));
        const selection = { $toCanvas: async () => ({ toBlob }) };

        const croppedFile = await exportCroppedFileFromSelection(selection as never, {
            fileName: 'photo.webp',
            mimeType: 'image/webp',
        });

        expect(croppedFile.type).toBe('image/png');
    });

    it('exports a cropped file from cropper selection canvas output', async () => {
        const toBlob = vi.fn((callback: BlobCallback) => {
            callback(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));
        });
        const canvas = {
            toBlob,
        } as unknown as HTMLCanvasElement;

        const selection = {
            $toCanvas: vi.fn(async () => canvas),
        };

        const croppedFile = await exportCroppedFileFromSelection(selection as never, {
            fileName: 'photo.png',
            mimeType: 'image/png',
        });

        expect(selection.$toCanvas).toHaveBeenCalledWith({
            width: 2048,
            beforeDraw: undefined,
        });
        expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/png', undefined);
        expect(croppedFile.type).toBe('image/png');
        expect(croppedFile.name).toBe('photo.png');
    });

    it('fills jpeg exports with a white background', async () => {
        const toBlob = vi.fn((callback: BlobCallback) => {
            callback(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }));
        });
        const canvas = {
            toBlob,
        } as unknown as HTMLCanvasElement;

        const selection = {
            $toCanvas: vi.fn(async () => canvas),
        };

        await exportCroppedFileFromSelection(selection as never, {
            fileName: 'photo.jpg',
            mimeType: 'image/jpeg',
        });

        expect(selection.$toCanvas).toHaveBeenCalledWith({
            width: 2048,
            beforeDraw: expect.any(Function),
        });
        expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.92);
    });
});

describe('fitCropToSurface', () => {
    /** The part of the image that the selection keeps, in fractions of the image. */
    const keptPart = ({ image, selection }: { image: ImageCropRect; selection: ImageCropRect }) => [
        (selection.x - image.x) / image.width,
        (selection.y - image.y) / image.height,
        selection.width / image.width,
        selection.height / image.height,
    ];

    // A 4:3 image zoomed twice, moved off the center, in a surface of 528 x 448.
    const square = {
        image: { x: -200, y: -100, width: 1056, height: 792 },
        selection: { x: 66, y: 26, width: 396, height: 396 },
    };
    const banner = {
        image: { x: -300, y: -200, width: 1056, height: 792 },
        selection: { x: 0, y: 76, width: 528, height: 297 },
    };

    it.each([
        { change: 'a sentence takes some of the height', crop: square, ratio: 1, surface: { width: 528, height: 376 } },
        { change: 'the phone is turned', crop: banner, ratio: 16 / 9, surface: { width: 295, height: 540 } },
        { change: 'the window grows', crop: square, ratio: 1, surface: { width: 888, height: 720 } },
    ])('keeps the same part of the image, centered and entirely visible, when $change', ({ crop, ratio, surface }) => {
        const fitted = fitCropToSurface(crop.image, crop.selection, ratio, surface);
        const { selection } = fitted;

        keptPart(crop).forEach((fraction, index) => expect(keptPart(fitted)[index]).toBeCloseTo(fraction, 2));
        expect(selection.x).toBeGreaterThanOrEqual(0);
        expect(selection.y).toBeGreaterThanOrEqual(0);
        expect(Math.abs(surface.width - selection.width - 2 * selection.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(surface.height - selection.height - 2 * selection.y)).toBeLessThanOrEqual(1);
    });

    it('leaves no empty strip in the selection of an image that is not zoomed', () => {
        const { image, selection } = fitCropToSurface(
            { x: 0, y: 26, width: 528, height: 396 },
            { x: 0, y: 76, width: 528, height: 297 },
            16 / 9,
            { width: 295, height: 540 },
        );

        expect(image.x).toBeLessThanOrEqual(selection.x);
        expect(image.y).toBeLessThanOrEqual(selection.y);
        expect(image.x + image.width).toBeGreaterThanOrEqual(selection.x + selection.width);
        expect(image.y + image.height).toBeGreaterThanOrEqual(selection.y + selection.height);
    });
});
