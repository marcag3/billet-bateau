import { vi } from 'vitest';

/** The crop surface that is open, the image it was given, and what it draws when the image is exported. */
export const cropper = {
    source: null as HTMLImageElement | null,
    canvas: null as EventTarget | null,
    toCanvas: vi.fn<() => Promise<HTMLCanvasElement>>(),
};

class FakeCropper {
    image = Object.assign(document.createElement('div'), {
        $image: new Image(),
        $ready: async () => {},
        $getTransform: () => [1, 0, 0, 1, 0, 0],
        $setTransform: () => {},
    });
    selection = Object.assign(document.createElement('div'), {
        $change: () => {},
        $toCanvas: cropper.toCanvas,
    });
    canvas = document.createElement('div');
    constructor(image: HTMLImageElement, { container }: { container: Element }) {
        container.append(this.canvas);
        cropper.canvas = this.canvas;
        cropper.source = image;
    }
    getCropperImage = () => this.image;
    getCropperSelection = () => this.selection;
    getCropperCanvas = () => this.canvas;
    destroy = () => {};
}

/** Stands in for `cropperjs`: the real one waits for an image, which never loads here. */
export const cropperModule = { default: FakeCropper, EVENT_ACTION: 'action' };
