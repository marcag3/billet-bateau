import type { CropperSelection } from 'cropperjs';
import { TechnicalError } from './technical-error';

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

/**
 * The same part of the image, selected in a crop surface that has another size. The new selection is centered, and
 * as large as at the opening: it fits in the image, itself entirely visible in the surface.
 */
export function fitCropToSurface(
    image: ImageCropRect,
    selection: ImageCropRect,
    aspectRatio: number,
    surface: { width: number; height: number },
): { image: ImageCropRect; selection: ImageCropRect } {
    const visibleImage = containedSize(image.width / image.height, surface);
    const size = containedSize(aspectRatio, visibleImage);
    // Whole pixels, as the cropper rounds them.
    const width = Math.floor(size.width);
    const height = Math.floor(size.height);
    const fittedSelection = {
        x: Math.floor((surface.width - width) / 2),
        y: Math.floor((surface.height - height) / 2),
        width,
        height,
    };

    const scale = Math.max(width / selection.width, height / selection.height);
    const selectionCenterX = selection.x + selection.width / 2;
    const selectionCenterY = selection.y + selection.height / 2;
    const fittedImage = {
        x: fittedSelection.x + width / 2 - (selectionCenterX - image.x) * scale,
        y: fittedSelection.y + height / 2 - (selectionCenterY - image.y) * scale,
        width: image.width * scale,
        height: image.height * scale,
    };

    return {
        image: { ...fittedImage, ...clampCoverPan(fittedImage, fittedSelection) },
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
                    reject(new TechnicalError('Unable to export cropped image.'));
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
