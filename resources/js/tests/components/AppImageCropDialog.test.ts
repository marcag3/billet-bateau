import { enableAutoUnmount, mount } from '@vue/test-utils';
import * as Sentry from '@sentry/vue';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import AppImageCropDialog from '../../components/molecules/AppImageCropDialog.vue';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { cropper } from '../mocks/cropper';
import { button, settleDialogs } from '../mocks/dialogs';

vi.mock('cropperjs', async () => (await import('../mocks/cropper')).cropperModule);
vi.mock('@sentry/vue', () => ({ captureException: vi.fn() }));

enableAutoUnmount(afterEach);

const texts = fr.imageUploadField;
const alertText = () => document.querySelector('.q-dialog [role="alert"]')?.textContent?.trim();

/** What `$toCanvas` gives: a canvas that the browser encodes to this blob, or to nothing. */
const canvasOf = (blob: Blob | null) =>
    ({ toBlob: (callback: BlobCallback) => callback(blob) }) as unknown as HTMLCanvasElement;

async function openDialog() {
    const wrapper = mount(AppImageCropDialog, {
        attachTo: document.body,
        props: {
            modelValue: false,
            'onUpdate:modelValue': (modelValue: boolean) => wrapper.setProps({ modelValue }),
            imageFile: new File(['x'], 'photo.jpg', { type: 'image/jpeg' }),
            aspectRatio: 1,
            fileName: 'photo.jpg',
            mimeType: 'image/jpeg',
        },
        global: {
            plugins: [
                [Quasar, quasarOptions],
                createI18n({ legacy: false, locale: 'fr', messages: { fr } }),
            ],
        },
    });
    await wrapper.setProps({ modelValue: true });
    await settleDialogs();
    return wrapper;
}

async function apply(): Promise<void> {
    button(texts.cropApply).click();
    await settleDialogs();
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(Sentry.captureException).mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

it('gives the slider a name and a value that a screen reader can say', async () => {
    await openDialog();
    const slider = document.querySelector('[role="slider"]')!;

    expect(document.getElementById(slider.getAttribute('aria-labelledby') ?? '')?.textContent?.trim()).toBe(texts.cropZoom);
    expect(slider.getAttribute('aria-valuetext')?.replace(/\s/g, ' ')).toBe('100 %');
});

it('names the image in the language of the app, or the cropper names it in English', async () => {
    await openDialog();

    expect(cropper.source?.alt).toBe(texts.cropImage);
});

describe('when the cropped image cannot be made', () => {
    it.each([
        { reason: 'the browser encodes nothing', fail: () => cropper.toCanvas.mockResolvedValueOnce(canvasOf(null)) },
        { reason: 'the crop cannot be drawn', fail: () => cropper.toCanvas.mockRejectedValueOnce(new Error('no canvas')) },
    ])('says it in the dialog, which stays open, and reports it: $reason', async ({ fail }) => {
        const wrapper = await openDialog();
        fail();

        await apply();

        expect(alertText()).toBe("L'image n'a pas pu être recadrée. Réessayez, ou annulez et choisissez-en une autre.");
        expect(wrapper.props('modelValue')).toBe(true);
        expect(wrapper.emitted('apply')).toBeUndefined();
        expect(Sentry.captureException).toHaveBeenCalledOnce();
    });

    it('applies the image when the person tries again, without the sentence meanwhile', async () => {
        const wrapper = await openDialog();
        cropper.toCanvas.mockResolvedValueOnce(canvasOf(null));
        await apply();

        let finish = (_canvas: HTMLCanvasElement): void => {};
        cropper.toCanvas.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
        await apply();
        expect(alertText()).toBeUndefined();
        // A disabled button loses the focus, and the keyboard starts again from the top of the page.
        expect(document.querySelector('.q-dialog button:disabled')).toBeNull();

        finish(canvasOf(new Blob(['x'], { type: 'image/jpeg' })));
        await settleDialogs();
        expect(wrapper.emitted('apply')).toHaveLength(1);
        expect(wrapper.props('modelValue')).toBe(false);
    });

    it.each([
        { change: 'moves the image', act: () => cropper.canvas?.dispatchEvent(new Event('action', { bubbles: true })) },
        {
            change: 'zooms',
            act: () =>
                document
                    .querySelector('.q-dialog [role="slider"]')
                    ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', keyCode: 39, bubbles: true })),
        },
    ])('takes the sentence away when the person $change', async ({ act }) => {
        await openDialog();
        cropper.toCanvas.mockResolvedValueOnce(canvasOf(null));
        await apply();
        expect(alertText()).toBeDefined();

        act();
        await settleDialogs();

        expect(alertText()).toBeUndefined();
    });

    it('opens without the sentence after a cancel', async () => {
        const wrapper = await openDialog();
        cropper.toCanvas.mockResolvedValueOnce(canvasOf(null));
        await apply();
        button(fr.common.cancel).click();
        await settleDialogs();
        expect(wrapper.props('modelValue')).toBe(false);

        await wrapper.setProps({ modelValue: true });
        await settleDialogs();

        expect(document.querySelector('.q-dialog')).not.toBeNull();
        expect(alertText()).toBeUndefined();
    });
});
