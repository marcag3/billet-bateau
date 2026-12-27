import { vi } from 'vitest';

/** The crop surface that is open, and what it draws when the image is exported. */
export const cropper = {
    canvas: null as EventTarget | null,
    toCanvas: vi.fn<() => Promise<HTMLCanvasElement>>(),
};

class FakeCropper {
    image = Object.assign(document.createElement('div'), {
        $image: new Image(),
        $ready: async () => {},
        $getTransform: () => [1, 0, 0, 1],
        $resetTransform: () => {},
        $scale: () => {},
        $move: () => {},
        $zoom: () => {},
    });
    selection = Object.assign(document.createElement('div'), {
        $center: () => {},
        $render: () => {},
        $toCanvas: cropper.toCanvas,
    });
    canvas = document.createElement('div');
    constructor(_image: HTMLImageElement, { container }: { container: Element }) {
        container.append(this.canvas);
        cropper.canvas = this.canvas;
    }
    getCropperImage = () => this.image;
    getCropperSelection = () => this.selection;
    getCropperCanvas = () => this.canvas;
    destroy = () => {};
}

/** Stands in for `cropperjs`: the real one waits for an image, which never loads here. */
export const cropperModule = { default: FakeCropper, EVENT_ACTION: 'action' };
