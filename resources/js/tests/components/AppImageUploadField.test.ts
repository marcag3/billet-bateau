import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import lang from 'quasar/lang/en-US';
import AppImageUploadField from '../../components/molecules/AppImageUploadField.vue';
import { readSyncError } from '../../powersync/sync-error';
import { recordSyncFacts } from '../../powersync/sync-health-state';
import { ServerUnreachableError } from '../../services/http.client';
import { uploadImageViaPresignedPut } from '../../utilities/image-uploader';

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({
        t: (key: string) => key,
        locale: { value: 'fr' },
    }),
}));

vi.mock('../../utilities/image-uploader', () => ({
    uploadImageViaPresignedPut: vi.fn(),
}));

describe('AppImageUploadField', () => {
    let wrapper: VueWrapper<InstanceType<typeof AppImageUploadField>> | null = null;
    const createObjectUrl = vi.fn(() => 'blob:test-preview');
    const revokeObjectUrl = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal(
            'URL',
            Object.assign(URL, {
                createObjectURL: createObjectUrl,
                revokeObjectURL: revokeObjectUrl,
            }),
        );
    });

    afterEach(() => {
        if (wrapper) {
            wrapper.unmount();
            wrapper = null;
        }
        vi.unstubAllGlobals();
    });

    function mountField(
        extraProps: Record<string, unknown> = {},
    ): VueWrapper<InstanceType<typeof AppImageUploadField>> {
        wrapper = mount(AppImageUploadField, {
            props: {
                label: 'Upload',
                presignUrl: '/api/presign',
                croppable: false,
                ...extraProps,
            },
            global: {
                plugins: [[Quasar, { lang }]],
            },
        });
        return wrapper;
    }

    /** Only says that it is large: comparing real megabytes takes seconds. */
    function imageOf(size: number, name: string, type: string): File {
        return Object.defineProperty(new File([name], name, { type }), 'size', { value: size });
    }

    async function choose(mounted: ReturnType<typeof mountField>, file: File): Promise<void> {
        mounted.findComponent({ name: 'QFile' }).vm.$emit('update:modelValue', file);
        await flushPromises();
    }

    it('uploads the selected file as-is when explicitly requested', async () => {
        const mounted = mountField();
        const selectedFile = new File(['binary'], 'photo.jpg', { type: 'image/jpeg' });
        const uploadResult = {
            publicUrl: 'https://cdn.test/banner.jpg',
            objectKey: 'programs/banner.jpg',
            mimeType: 'image/jpeg',
            sizeBytes: selectedFile.size,
            etag: 'etag-1',
        };

        vi.mocked(uploadImageViaPresignedPut).mockResolvedValue(uploadResult);

        const qFile = mounted.findComponent({ name: 'QFile' });
        qFile.vm.$emit('update:modelValue', selectedFile);
        await flushPromises();

        expect(createObjectUrl).toHaveBeenCalledWith(selectedFile);
        expect(uploadImageViaPresignedPut).not.toHaveBeenCalled();

        const result = await mounted.vm.uploadIfNeeded();

        expect(uploadImageViaPresignedPut).toHaveBeenCalledTimes(1);
        expect(uploadImageViaPresignedPut).toHaveBeenCalledWith(selectedFile, '/api/presign');
        expect(result).toEqual(uploadResult);
        expect(mounted.emitted('uploaded')?.[0]).toEqual([uploadResult]);
    });

    it('emits cleared when pending selection is removed', async () => {
        const mounted = mountField();
        const selectedFile = new File(['binary'], 'photo.jpg', { type: 'image/jpeg' });

        const qFile = mounted.findComponent({ name: 'QFile' });
        qFile.vm.$emit('update:modelValue', selectedFile);
        await flushPromises();

        const removeButton = mounted
            .findAllComponents({ name: 'QBtn' })
            .find((button) => button.text() === 'imageUploadField.clear');

        expect(removeButton).toBeTruthy();
        await removeButton!.trigger('click');

        expect(mounted.emitted('cleared')).toBeTruthy();
    });

    it('gives the focus to the name of the field once the image is removed: Enter pressed twice opens nothing', async () => {
        const mounted = mountField();
        document.body.append(mounted.element);
        mounted.findComponent({ name: 'QFile' }).vm.$emit('update:modelValue', imageOf(10, 'a.png', 'image/png'));
        await flushPromises();
        const removeButton = mounted.findAll('button').find((button) => button.text() === 'imageUploadField.clear')!;
        removeButton.element.focus();
        await removeButton.trigger('click');
        await flushPromises();

        expect(document.activeElement?.textContent?.trim()).toBe('Upload');
    });

    it('shows an inline error for invalid file types', async () => {
        const mounted = mountField();
        const invalidFile = new File(['binary'], 'notes.txt', { type: 'text/plain' });

        const qFile = mounted.findComponent({ name: 'QFile' });
        qFile.vm.$emit('update:modelValue', invalidFile);
        await flushPromises();

        expect(mounted.text()).toContain('imageUploadField.invalidType');
        expect(uploadImageViaPresignedPut).not.toHaveBeenCalled();
    });

    it('says which types to choose when the file picker refuses a file', async () => {
        const mounted = mountField();

        mounted.findComponent({ name: 'QFile' }).vm.$emit('rejected', [{ failedPropValidation: 'accept' }]);
        await flushPromises();

        expect(mounted.get('[role="alert"]').text()).toBe('imageUploadField.invalidType');
    });

    it.each([
        ['no image', ''],
        ['an image', 'https://cdn.test/existing.webp'],
    ])('ties the error to the control while the field shows %s', async (_shown, existingImageUrl) => {
        const mounted = mountField({ existingImageUrl });
        const control = mounted.get('[role="button"][aria-label="Upload"]');
        expect(control.attributes()).not.toHaveProperty('aria-invalid');
        expect(control.attributes()).not.toHaveProperty('aria-describedby');

        await choose(mounted, new File(['binary'], 'notes.txt', { type: 'text/plain' }));

        expect(control.attributes('aria-invalid')).toBe('true');
        expect(mounted.get(`[id="${control.attributes('aria-describedby')}"]`).text()).toBe('imageUploadField.invalidType');

        await choose(mounted, new File(['binary'], 'photo.jpg', { type: 'image/jpeg' }));

        expect(control.attributes()).not.toHaveProperty('aria-invalid');
        expect(control.attributes()).not.toHaveProperty('aria-describedby');
    });

    it('no longer counts as an error to correct once the form is saved without the refused image, but still says why', async () => {
        const mounted = mountField();
        const control = mounted.get('[role="button"][aria-label="Upload"]');
        await choose(mounted, new File(['binary'], 'notes.txt', { type: 'text/plain' }));

        await mounted.vm.uploadIfNeeded();
        await flushPromises();

        expect(control.attributes()).not.toHaveProperty('aria-invalid');
        expect(mounted.get(`[id="${control.attributes('aria-describedby')}"]`).text()).toBe('imageUploadField.invalidType');
    });

    it('refuses an empty file', async () => {
        const mounted = mountField({ croppable: true });

        await choose(mounted, new File([], 'photo.jpg', { type: 'image/jpeg' }));

        expect(mounted.get('[role="alert"]').text()).toBe('imageUploadField.unreadable');
        expect(mounted.findComponent({ name: 'AppImageCropDialog' }).props('modelValue')).toBe(false);
    });

    it('says that the image cannot be read when the crop dialog cannot open it', async () => {
        const mounted = mountField({ croppable: true });
        await choose(mounted, new File(['x'], 'photo.jpg', { type: 'image/jpeg' }));

        mounted.findComponent({ name: 'AppImageCropDialog' }).vm.$emit('unreadable');
        await flushPromises();

        expect(mounted.get('[role="alert"]').text()).toBe('imageUploadField.unreadable');
    });

    it('refuses an image over 12 MB before sending it, and keeps the one chosen before', async () => {
        const mounted = mountField();
        const accepted = imageOf(12_582_912, 'limit.png', 'image/png');
        await choose(mounted, accepted);
        expect(mounted.find('[role="alert"]').exists()).toBe(false);

        await choose(mounted, imageOf(12_582_913, 'large.png', 'image/png'));

        expect(mounted.get('[role="alert"]').text()).toBe('imageUploadField.tooLarge');
        await mounted.vm.uploadIfNeeded();
        expect(uploadImageViaPresignedPut).toHaveBeenCalledOnce();
        expect(vi.mocked(uploadImageViaPresignedPut).mock.calls[0]?.[0].name).toBe('limit.png');
    });

    it('accepts a large original that the crop makes smaller', async () => {
        const mounted = mountField({ croppable: true });
        await choose(mounted, imageOf(12_582_913, 'large.jpg', 'image/jpeg'));
        const cropDialog = mounted.findComponent({ name: 'AppImageCropDialog' });
        expect(cropDialog.props('modelValue')).toBe(true);

        cropDialog.vm.$emit('apply', new File(['small'], 'large.jpg', { type: 'image/jpeg' }));
        await flushPromises();

        expect(mounted.vm.hasPendingSelection).toBe(true);
        expect(mounted.find('[role="alert"]').exists()).toBe(false);
    });

    it('renders action buttons below the preview image', async () => {
        const mounted = mountField({
            existingImageUrl: 'https://cdn.test/existing.webp',
            previewMaxWidthPx: 88,
            previewRatio: 1,
            allowClearExisting: true,
        });

        const cardSections = mounted.findAllComponents({ name: 'QCardSection' });
        expect(cardSections).toHaveLength(2);

        const previewBottom = cardSections[0]!.element.getBoundingClientRect().bottom;
        const actionsTop = cardSections[1]!.element.getBoundingClientRect().top;

        expect(actionsTop).toBeGreaterThanOrEqual(previewBottom - 1);
        expect(cardSections[1]!.text()).toContain('imageUploadField.replace');
    });

    it('emits clear-existing when removing an existing remote image', async () => {
        const mounted = mountField({
            existingImageUrl: 'https://cdn.test/existing.webp',
            allowClearExisting: true,
        });

        const removeButton = mounted
            .findAllComponents({ name: 'QBtn' })
            .find((button) => button.text() === 'imageUploadField.remove');

        expect(removeButton).toBeTruthy();
        await removeButton!.trigger('click');

        expect(mounted.emitted('clear-existing')).toBeTruthy();
    });

    it('opens the crop dialog after selecting a file when croppable', async () => {
        const mounted = mountField({ croppable: true });
        const selectedFile = new File(['binary'], 'photo.jpg', { type: 'image/jpeg' });

        const qFile = mounted.findComponent({ name: 'QFile' });
        qFile.vm.$emit('update:modelValue', selectedFile);
        await flushPromises();

        const cropDialog = mounted.findComponent({ name: 'AppImageCropDialog' });
        expect(cropDialog.exists()).toBe(true);
        expect(cropDialog.props('imageFile')).toStrictEqual(selectedFile);
        expect(uploadImageViaPresignedPut).not.toHaveBeenCalled();
    });

    it('says that the image was not sent when the server is out of reach, and keeps it', async () => {
        const mounted = mountField();
        mounted.findComponent({ name: 'QFile' }).vm.$emit('update:modelValue', new File(['x'], 'a.jpg', { type: 'image/jpeg' }));
        await flushPromises();
        vi.mocked(uploadImageViaPresignedPut).mockRejectedValue(new ServerUnreachableError('/api/presign'));

        await expect(mounted.vm.uploadIfNeeded()).rejects.toThrow('imageUploadField.notSent');
        await flushPromises();

        expect(mounted.get('[role="alert"]').text()).toBe('imageUploadField.notSent');
        expect(mounted.vm.hasPendingSelection).toBe(true);
    });

    it('says before any choice that an image needs a connection, only while the network is missing', async () => {
        const mounted = mountField();
        expect(mounted.text()).not.toContain('imageUploadField.needsConnection');

        // A Wi-Fi without Internet: the browser believes that it is online.
        recordSyncFacts({ isConnected: false, downloadError: readSyncError('Failed to fetch'), serverAnswers: false });
        await flushPromises();
        expect(mounted.text()).toContain('imageUploadField.needsConnection');

        recordSyncFacts({ isConnected: true, downloadError: null });
        await flushPromises();
        expect(mounted.text()).not.toContain('imageUploadField.needsConnection');
    });
});
