import { flushPromises, mount } from '@vue/test-utils';
import type { CropperImage, CropperSelection } from 'cropperjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { useImageCropper } from '../../composables/useImageCropper';

// With the real cropper: a double would only repeat what we believe of it. What happy-dom lacks is the image, which
// never loads, and the layout.
const natural = { width: 3000, height: 2000 };
const surface = { width: 528, height: 464 };
/** The dialog grows while it opens, and what the browser measures on the screen with it. */
const openingScale = 0.98;

beforeEach(() => {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockImplementation(() => natural.width);
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockImplementation(() => natural.height);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => surface.width);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => surface.height);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const image = this.closest<CropperImage>('cropper-image');
        const { x, y, width, height } = image?.$getTransform ? imageBounds(image) : { x: 0, y: 0, ...surface };

        return new DOMRect(
            300 + x * openingScale,
            100 + y * openingScale,
            width * openingScale,
            height * openingScale,
        );
    });
});

afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    Object.assign(surface, { width: 528, height: 464 });
});

/** Where the image is drawn, in the exported file too: scaled around its center, then moved. */
function imageBounds(image: CropperImage) {
    const [scale, , , , moveX, moveY] = image.$getTransform();
    const width = natural.width * scale;
    const height = natural.height * scale;

    return { x: (natural.width - width) / 2 + moveX, y: (natural.height - height) / 2 + moveY, width, height };
}

async function openCropper(aspectRatio: number) {
    let cropper!: ReturnType<typeof useImageCropper>;
    mount(
        defineComponent({
            setup() {
                cropper = useImageCropper();
                return () => h('div');
            },
        }),
    );
    const container = document.createElement('div');
    document.body.append(container);
    const source = new Image();
    source.src = 'blob:photo';
    await cropper.mount(container, source, aspectRatio);
    // The cropper finishes some of its own work after its image is ready.
    await flushPromises();

    const image = container.querySelector<CropperImage>('cropper-image') as CropperImage;
    const selection = container.querySelector<CropperSelection>('cropper-selection') as CropperSelection;

    return {
        cropper,
        image,
        width: () => imageBounds(image).width,
        /** The point of the image at the center of the selection, in fractions of the image. */
        center: () => {
            const { x, y, width, height } = imageBounds(image);
            return [
                (selection.x + selection.width / 2 - x) / width,
                (selection.y + selection.height / 2 - y) / height,
            ];
        },
        /** The widest empty strip along a side of the selection. */
        emptyStrip: () => {
            const { x, y, width, height } = imageBounds(image);
            return Math.max(
                x - selection.x,
                y - selection.y,
                selection.x + selection.width - x - width,
                selection.y + selection.height - y - height,
            );
        },
        turnWheel: (deltaY: number) => image.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true })),
    };
}

describe.each([{ aspectRatio: 16 / 9 }, { aspectRatio: 1 }])('with a ratio of $aspectRatio', ({ aspectRatio }) => {
    it('covers the selection while the dialog is still growing', async () => {
        const { cropper, emptyStrip, center } = await openCropper(aspectRatio);

        expect(cropper.getSelection()?.width).toBeGreaterThan(300);
        expect(emptyStrip()).toBeCloseTo(0, 6);
        center().forEach((fraction) => expect(fraction).toBeCloseTo(0.5, 6));
    });

    it('zooms around the center of the selection, and comes back to the image of the opening', async () => {
        const { cropper, width, center } = await openCropper(aspectRatio);
        const openingWidth = width();

        for (const zoom of [1.5, 3, 2, 1]) {
            cropper.setZoomMultiplier(zoom);

            expect(width()).toBeCloseTo(openingWidth * zoom, 6);
            center().forEach((fraction) => expect(fraction).toBeCloseTo(0.5, 6));
        }
    });

    it('comes back to an image that covers the selection after a move to a corner', async () => {
        const { cropper, image, width, emptyStrip } = await openCropper(aspectRatio);
        const openingWidth = width();
        cropper.setZoomMultiplier(3);
        image.$move(400, 300);

        cropper.setZoomMultiplier(1);

        expect(width()).toBeCloseTo(openingWidth, 6);
        expect(emptyStrip()).toBeCloseTo(0, 6);
    });

    it('covers the selection when the phone is turned, then at a zoom of 1', async () => {
        const { cropper, emptyStrip } = await openCropper(aspectRatio);
        cropper.setZoomMultiplier(3);

        for (const size of [{ width: 528, height: 169 }, { width: 295, height: 555 }, { width: 413, height: 277 }]) {
            Object.assign(surface, size);
            cropper.refit();
            expect(emptyStrip()).toBeLessThan(1e-6);
        }
        cropper.setZoomMultiplier(1);

        expect(emptyStrip()).toBeCloseTo(0, 6);
    });

    it('still covers the selection when the mouse wheel zooms out', async () => {
        const { width, emptyStrip, turnWheel } = await openCropper(aspectRatio);
        const openingWidth = width();

        turnWheel(100);

        expect(width()).toBeCloseTo(openingWidth, 6);
        expect(emptyStrip()).toBeCloseTo(0, 6);
    });
});
