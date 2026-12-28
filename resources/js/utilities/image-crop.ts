import type { CropperSelection } from 'cropperjs';

export type ImageCropRect = {
    x: number;
    y: number;
    width: number;
    height: number;
};

const DEFAULT_MAX_OUTPUT_DIMENSION = 2048;
const DEFAULT_JPEG_QUALITY = 0.92;

export function normalizeOutputMimeType(mimeType: string): string {
    const normalized = mimeType.trim().toLowerCase();
    if (normalized === 'image/x-png') {
        return 'image/png';
    }

    if (
        normalized === 'image/jpeg' ||
        normalized === 'image/png' ||
        normalized === 'image/webp'
    ) {
        return normalized;
    }

    return 'image/jpeg';
}

export function computeCoverBaseScale(
    imageWidth: number,
    imageHeight: number,
    cropWidth: number,
    cropHeight: number,
): number {
    if (imageWidth <= 0 || imageHeight <= 0 || cropWidth <= 0 || cropHeight <= 0) {
        return 1;
    }

    return Math.max(cropWidth / imageWidth, cropHeight / imageHeight);
}

export function clampCoverPan(
    imageBounds: ImageCropRect,
    selectionBounds: ImageCropRect,
): { x: number; y: number } {
    const minX = selectionBounds.x + selectionBounds.width - imageBounds.width;
    const maxX = selectionBounds.x;
    const minY = selectionBounds.y + selectionBounds.height - imageBounds.height;
    const maxY = selectionBounds.y;

    return {
        x: Math.min(maxX, Math.max(minX, imageBounds.x)),
        y: Math.min(maxY, Math.max(minY, imageBounds.y)),
    };
}

/** The image then just covers the selection. */
export const MIN_ZOOM = 1;

/** How many times larger the image is than what just covers the selection. */
export function readZoom(image: ImageCropRect, selection: ImageCropRect): number {
    return 1 / computeCoverBaseScale(image.width, image.height, selection.width, selection.height);
}

/**
 * The image at another zoom, where 1 just covers the selection. The same point of the image stays at the center of the
 * selection, except where that would leave a part of it empty.
 */
export function zoomImage(
    image: ImageCropRect,
    selection: ImageCropRect,
    zoom: number,
    newSelection = selection,
): ImageCropRect {
    const scale =
        Math.max(MIN_ZOOM, zoom) *
        computeCoverBaseScale(image.width, image.height, newSelection.width, newSelection.height);
    const selectionCenterX = selection.x + selection.width / 2;
    const selectionCenterY = selection.y + selection.height / 2;
    const zoomedImage = {
        x: newSelection.x + newSelection.width / 2 - (selectionCenterX - image.x) * scale,
        y: newSelection.y + newSelection.height / 2 - (selectionCenterY - image.y) * scale,
        width: image.width * scale,
        height: image.height * scale,
    };

    return { ...zoomedImage, ...clampCoverPan(zoomedImage, newSelection) };
}

/**
 * The image after a move or a zoom by hand, brought back over the whole selection. A zoom past a limit stops there,
 * around the point where the hand is.
 */
export function limitGesture(
    before: ImageCropRect,
    after: ImageCropRect,
    selection: ImageCropRect,
    maxZoom: number,
): ImageCropRect {
    const zoomBefore = readZoom(before, selection);
    const zoomAfter = readZoom(after, selection);
    const zoom = Math.min(maxZoom, Math.max(MIN_ZOOM, zoomAfter));
    // Each side of the image follows the zoom in a straight line, so the gesture stops part of the way.
    const share = zoom === zoomAfter ? 1 : (zoom - zoomBefore) / (zoomAfter - zoomBefore);
    const partOfTheWay = (from: number, to: number) => from + (to - from) * share;
    const image = {
        x: partOfTheWay(before.x, after.x),
        y: partOfTheWay(before.y, after.y),
        width: partOfTheWay(before.width, after.width),
        height: partOfTheWay(before.height, after.height),
    };

    return zoomImage(image, selection, zoom);
}

/**
 * The same part of the image, selected in a crop surface that has another size. The new selection is centered, and as
 * large as it can be: it fits in the image, itself entirely visible in the surface.
 */
export function fitCropToSurface(
    image: ImageCropRect,
    selection: ImageCropRect,
    aspectRatio: number,
    surface: { width: number; height: number },
): { image: ImageCropRect; selection: ImageCropRect } {
    const visibleImage = containedSize(image.width / image.height, surface);
    // Whole pixels, as the cropper rounds them.
    const width = Math.floor(containedSize(aspectRatio, visibleImage).width);
    const height = Math.round(width / aspectRatio);
    const fittedSelection = {
        x: Math.floor((surface.width - width) / 2),
        y: Math.floor((surface.height - height) / 2),
        width,
        height,
    };

    return {
        image: zoomImage(image, selection, readZoom(image, selection), fittedSelection),
        selection: fittedSelection,
    };
}

function containedSize(
    aspectRatio: number,
    bounds: { width: number; height: number },
): { width: number; height: number } {
    const width = Math.min(bounds.width, bounds.height * aspectRatio);

    return { width, height: width / aspectRatio };
}

export async function exportCroppedFileFromSelection(
    selection: CropperSelection,
    options: {
        fileName: string;
        mimeType: string;
        maxOutputDimension?: number;
        quality?: number;
    },
): Promise<File> {
    const mimeType = normalizeOutputMimeType(options.mimeType);
    const quality = options.quality ?? DEFAULT_JPEG_QUALITY;
    const maxOutputDimension = options.maxOutputDimension ?? DEFAULT_MAX_OUTPUT_DIMENSION;

    const canvas = await selection.$toCanvas({
        width: maxOutputDimension,
        beforeDraw:
            mimeType === 'image/jpeg'
                ? (context, outputCanvas) => {
                      context.fillStyle = '#ffffff';
                      context.fillRect(0, 0, outputCanvas.width, outputCanvas.height);
                  }
                : undefined,
    });

    return canvasToFile(canvas, options.fileName, mimeType, quality);
}

function canvasToFile(
    canvas: HTMLCanvasElement,
    fileName: string,
    mimeType: string,
    quality: number,
): Promise<File> {
    return new Promise((resolve, reject) => {
        canvas.toBlob(
            (blob) => {
                if (blob == null) {
                    reject(new Error('Unable to export cropped image.'));
                    return;
                }

                resolve(
                    new File([blob], fileName, {
                        // A browser without an encoder for the type answers with a PNG.
                        type: blob.type,
                        lastModified: Date.now(),
                    }),
                );
            },
            mimeType,
            mimeType === 'image/jpeg' ? quality : undefined,
        );
    });
}
