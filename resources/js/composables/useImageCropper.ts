import Cropper, {
    EVENT_ACTION,
    type CropperCanvas,
    type CropperImage,
    type CropperSelection,
} from 'cropperjs';
import { onBeforeUnmount, ref, shallowRef } from 'vue';
import {
    coverSelection,
    fitCropToSurface,
    zoomImage,
    type ImageCropRect,
} from '../utilities/image-crop';

const MIN_ZOOM_MULTIPLIER = 1;
const MAX_ZOOM_MULTIPLIER = 3;

function buildFixedAspectCropTemplate(aspectRatio: number): string {
    return `<cropper-canvas background>
  <cropper-image scalable translatable></cropper-image>
  <cropper-selection outlined aspect-ratio="${String(aspectRatio)}">
    <cropper-grid role="grid" bordered covered></cropper-grid>
    <cropper-crosshair centered></cropper-crosshair>
    <cropper-handle action="move" plain></cropper-handle>
  </cropper-selection>
</cropper-canvas>`;
}

/**
 * Where the image is in the canvas, as the export computes it. Not what the browser measures on the screen: that is
 * smaller while the dialog opens, and the selection is not.
 */
function getImageBounds(image: CropperImage): ImageCropRect {
    const { naturalWidth, naturalHeight } = image.$image;
    const [scale, , , , moveX, moveY] = image.$getTransform();
    const width = naturalWidth * scale;
    const height = naturalHeight * scale;

    // The image is scaled around its center.
    return {
        x: (naturalWidth - width) / 2 + moveX,
        y: (naturalHeight - height) / 2 + moveY,
        width,
        height,
    };
}

function placeImage(image: CropperImage, { x, y, width, height }: ImageCropRect): void {
    const { naturalWidth, naturalHeight } = image.$image;
    const scale = width / naturalWidth;

    image.$setTransform(
        scale,
        0,
        0,
        scale,
        x - (naturalWidth - width) / 2,
        y - (naturalHeight - height) / 2,
    );
}

function getSelectionBounds(selection: CropperSelection): ImageCropRect {
    return {
        x: selection.x,
        y: selection.y,
        width: selection.width,
        height: selection.height,
    };
}

/** Selects the same part of the image, as large as the canvas allows. */
function fitToCanvas(
    cropperImage: CropperImage,
    cropperSelection: CropperSelection,
    canvas: CropperCanvas,
    image: ImageCropRect,
    selection: ImageCropRect,
): void {
    const { aspectRatio } = cropperSelection;
    const fitted = fitCropToSurface(image, selection, aspectRatio, {
        width: canvas.offsetWidth,
        height: canvas.offsetHeight,
    });
    const { x, y, width, height } = fitted.selection;

    // Without a ratio, or the cropper rounds the size again, to one that the image may not cover.
    cropperSelection.$change(x, y, width, height, NaN);
    placeImage(cropperImage, fitted.image);
}

export function useImageCropper() {
    const cropper = shallowRef<Cropper | null>(null);
    const isReady = ref(false);
    /** The image was moved or zoomed since it was mounted. */
    const isAdjusted = ref(false);
    const zoom = ref(MIN_ZOOM_MULTIPLIER);

    let boundCanvas: CropperCanvas | null = null;
    let onCanvasAction: ((event: Event) => void) | null = null;

    function unbindPanClamping(): void {
        if (boundCanvas != null && onCanvasAction != null) {
            boundCanvas.removeEventListener(EVENT_ACTION, onCanvasAction);
        }

        boundCanvas = null;
        onCanvasAction = null;
    }

    function bindPanClamping(
        canvas: CropperCanvas,
        cropperImage: CropperImage,
        cropperSelection: CropperSelection,
    ): void {
        unbindPanClamping();

        onCanvasAction = () => {
            isAdjusted.value = true;
            placeImage(
                cropperImage,
                coverSelection(getImageBounds(cropperImage), getSelectionBounds(cropperSelection)),
            );
        };

        canvas.addEventListener(EVENT_ACTION, onCanvasAction);
        boundCanvas = canvas;
    }

    function destroy(): void {
        unbindPanClamping();
        cropper.value?.destroy();
        cropper.value = null;
        zoom.value = MIN_ZOOM_MULTIPLIER;
        isReady.value = false;
        isAdjusted.value = false;
    }

    async function mount(
        container: HTMLElement,
        image: HTMLImageElement,
        aspectRatio: number,
    ): Promise<void> {
        destroy();

        cropper.value = new Cropper(image, {
            container,
            template: buildFixedAspectCropTemplate(aspectRatio),
        });

        const cropperImage = cropper.value.getCropperImage();
        const cropperSelection = cropper.value.getCropperSelection();
        const canvas = cropper.value.getCropperCanvas();

        if (cropperImage == null || cropperSelection == null || canvas == null) {
            throw new Error('Unable to initialize cropper.');
        }

        await cropperImage.$ready();

        const { naturalWidth, naturalHeight } = cropperImage.$image;
        const wholeImage = { x: 0, y: 0, width: naturalWidth, height: naturalHeight };
        fitToCanvas(cropperImage, cropperSelection, canvas, wholeImage, wholeImage);
        bindPanClamping(canvas, cropperImage, cropperSelection);
        zoom.value = MIN_ZOOM_MULTIPLIER;
        isReady.value = true;
    }

    function setZoomMultiplier(multiplier: number): void {
        const cropperImage = cropper.value?.getCropperImage();
        const cropperSelection = cropper.value?.getCropperSelection();

        if (cropperImage == null || cropperSelection == null || !isReady.value) {
            return;
        }

        isAdjusted.value = true;
        placeImage(
            cropperImage,
            zoomImage(
                getImageBounds(cropperImage),
                getSelectionBounds(cropperSelection),
                Math.min(MAX_ZOOM_MULTIPLIER, multiplier),
            ),
        );
    }

    /** Keeps the same part of the image selected, and visible, after the container got another size. */
    function refit(): void {
        const cropperImage = cropper.value?.getCropperImage();
        const cropperSelection = cropper.value?.getCropperSelection();
        const canvas = cropper.value?.getCropperCanvas();

        if (
            cropperImage == null ||
            cropperSelection == null ||
            canvas == null ||
            !isReady.value
        ) {
            return;
        }

        fitToCanvas(
            cropperImage,
            cropperSelection,
            canvas,
            getImageBounds(cropperImage),
            getSelectionBounds(cropperSelection),
        );
    }

    function getSelection(): CropperSelection | null {
        return cropper.value?.getCropperSelection() ?? null;
    }

    onBeforeUnmount(destroy);

    return {
        isReady,
        isAdjusted,
        zoom,
        minZoomMultiplier: MIN_ZOOM_MULTIPLIER,
        maxZoomMultiplier: MAX_ZOOM_MULTIPLIER,
        mount,
        destroy,
        setZoomMultiplier,
        refit,
        getSelection,
    };
}
