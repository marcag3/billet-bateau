import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import lang from 'quasar/lang/en-US';
import AppImageUploadField from '../../components/molecules/AppImageUploadField.vue';
import { publishSyncHealthSnapshot } from '../../powersync/sync-health-state';
import { ServerUnreachableError } from '../../services/http.client';
import { uploadImageViaPresignedPut } from '../../utilities/image-uploader';

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({
        t: (key: string) => key,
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

    it('shows an inline error for invalid file types', async () => {
        const mounted = mountField();
        const invalidFile = new File(['binary'], 'notes.txt', { type: 'text/plain' });

        const qFile = mounted.findComponent({ name: 'QFile' });
        qFile.vm.$emit('update:modelValue', invalidFile);
        await flushPromises();

        expect(mounted.text()).toContain('imageUploadField.invalidType');
        expect(mounted.emitted('error')?.[0]).toEqual(['imageUploadField.invalidType']);
        expect(uploadImageViaPresignedPut).not.toHaveBeenCalled();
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
        publishSyncHealthSnapshot({ hasBootstrapped: true, connected: false, downloadError: 'Failed to fetch' });
        await flushPromises();
        expect(mounted.text()).toContain('imageUploadField.needsConnection');

        publishSyncHealthSnapshot({ hasBootstrapped: true, connected: true, downloadError: '' });
        await flushPromises();
        expect(mounted.text()).not.toContain('imageUploadField.needsConnection');
    });
});
