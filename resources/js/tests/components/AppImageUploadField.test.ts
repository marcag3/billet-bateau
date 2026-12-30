import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import lang from 'quasar/lang/en-US';
import { h } from 'vue';
import AppImageUploadField from '../../components/molecules/AppImageUploadField.vue';
import AppForm from '../../components/ui/AppForm.vue';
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
    let wrapper: VueWrapper | null = null;
    const save = vi.fn();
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
        const props = { label: 'Upload', presignUrl: '/api/presign', croppable: false, ...extraProps };
        wrapper = mount(AppForm, {
            props: { hasChanges: 'not-asked', onSubmit: save },
            slots: { default: () => h(AppImageUploadField, props) },
            global: {
                plugins: [[Quasar, { lang }]],
            },
        });
        return wrapper.findComponent(AppImageUploadField);
    }

    /** Whether the form around the field was saved. */
    async function submit(): Promise<boolean> {
        save.mockClear();
        await wrapper!.trigger('submit');
        await flushPromises();
        return save.mock.calls.length > 0;
    }

    const removeRefused = (mounted: ReturnType<typeof mountField>) =>
        mounted.findAll('button').find((button) => button.text() === 'imageUploadField.removeRefused');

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
        document.body.append(wrapper!.element);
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

    it.each<[string, (mounted: ReturnType<typeof mountField>) => Promise<unknown> | void]>([
        ['of a wrong type', (mounted) => choose(mounted, new File(['x'], 'notes.txt', { type: 'text/plain' }))],
        ['that the file picker refuses', (mounted) => mounted.findComponent({ name: 'QFile' }).vm.$emit('rejected', [])],
        ['that is empty', (mounted) => choose(mounted, new File([], 'a.jpg', { type: 'image/jpeg' }))],
        ['that is damaged', (mounted) => mounted.findComponent({ name: 'AppImageCropDialog' }).vm.$emit('unreadable')],
        ['too large once cropped', (mounted) => mounted.findComponent({ name: 'AppImageCropDialog' }).vm.$emit('apply', imageOf(12_582_913, 'a.png', 'image/png'))],
    ])('stops the form on a file %s, until it is removed', async (_which, refuse) => {
        const mounted = mountField({ croppable: true });
        await refuse(mounted);
        await flushPromises();

        expect(await submit()).toBe(false);
        expect(mounted.find('[role="alert"]').exists()).toBe(true);

        await removeRefused(mounted)!.trigger('click');
        expect(mounted.find('[role="alert"]').exists()).toBe(false);
        expect(removeRefused(mounted)).toBeUndefined();
        expect(await submit()).toBe(true);
    });

    it('keeps the image chosen before when the refused one is removed, and gives the focus to the name of the field', async () => {
        const mounted = mountField();
        document.body.append(wrapper!.element);
        await choose(mounted, imageOf(10, 'good.png', 'image/png'));
        await choose(mounted, new File(['x'], 'notes.txt', { type: 'text/plain' }));
        const remove = removeRefused(mounted)!;
        remove.element.focus();
        await remove.trigger('click');
        await flushPromises();

        expect(document.activeElement?.textContent?.trim()).toBe('Upload');
        await mounted.vm.uploadIfNeeded();
        expect(vi.mocked(uploadImageViaPresignedPut).mock.calls[0]?.[0].name).toBe('good.png');
    });

    it('still stops the form when the crop of another image is cancelled', async () => {
        const mounted = mountField({ croppable: true });
        await choose(mounted, new File(['x'], 'notes.txt', { type: 'text/plain' }));
        await choose(mounted, imageOf(10, 'good.png', 'image/png'));
        const cropDialog = mounted.findComponent({ name: 'AppImageCropDialog' });
        cropDialog.vm.$emit('cancel');
        await flushPromises();

        expect(mounted.get('[role="alert"]').text()).toBe('imageUploadField.invalidType');
        expect(await submit()).toBe(false);

        cropDialog.vm.$emit('apply', imageOf(10, 'good.png', 'image/png'));
        await flushPromises();
        expect(await submit()).toBe(true);
    });

    it('lets the form be saved again after a sending that failed, and says it again once a refused file is removed', async () => {
        const mounted = mountField();
        await choose(mounted, imageOf(10, 'good.png', 'image/png'));
        vi.mocked(uploadImageViaPresignedPut).mockRejectedValueOnce(new ServerUnreachableError('/api/presign'));
        await expect(mounted.vm.uploadIfNeeded()).rejects.toThrow('imageUploadField.notSent');
        await flushPromises();
        expect(removeRefused(mounted)).toBeUndefined();
        expect(await submit()).toBe(true);

        await choose(mounted, new File(['x'], 'notes.txt', { type: 'text/plain' }));
        expect(mounted.get('[role="alert"]').text()).toBe('imageUploadField.invalidType');
        expect(await submit()).toBe(false);

        await removeRefused(mounted)!.trigger('click');
        expect(mounted.get('[role="alert"]').text()).toBe('imageUploadField.notSent');
        expect(await submit()).toBe(true);
    });

    it('frees the form when it moves to another row', async () => {
        const mounted = mountField();
        await choose(mounted, new File(['x'], 'notes.txt', { type: 'text/plain' }));
        expect(await submit()).toBe(false);

        mounted.vm.clearSelection();
        await flushPromises();

        expect(mounted.find('[role="alert"]').exists()).toBe(false);
        expect(await submit()).toBe(true);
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
