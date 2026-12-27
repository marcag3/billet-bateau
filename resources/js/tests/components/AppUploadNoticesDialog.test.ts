import { flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppUploadNoticesDialog from '../../components/organisms/AppUploadNoticesDialog.vue';
import { useUploadNotices } from '../../composables/useUploadNotices';
import { outboxPendingCount, powerSyncDbRef } from '../../powersync/powersync-runtime-state';
import { publishSyncHealthSnapshot, resetSyncHealthSnapshot } from '../../powersync/sync-health-state';
import { isUploadNoticesDialogOpen, uploadNotices, type UploadNotice } from '../../powersync/upload-notices';
import { uploadQueueBlock } from '../../powersync/upload-queue-block';
import { quasarOptions } from '../../quasar.options';
import { i18n } from '../../utilities/i18n';

const notice: UploadNotice = {
    id: 'rejected:passengers:1',
    outcome: 'rejected',
    entity_type: 'passengers',
    op: 'PATCH',
    name: 'Sam',
    booking_name: 'Julie Roy',
    trip_name: 'Lake tour',
    departure_at: '2026-07-01T14:15:00Z',
    timezone: 'America/Toronto',
    details: 'Window seat',
    reasons: ['Already arrived.'],
    recorded_at: '2026-07-01T18:00:00Z',
};

afterEach(() => {
    uploadNotices.value = [];
    isUploadNoticesDialogOpen.value = false;
    powerSyncDbRef.value = null;
});

describe('AppUploadNoticesDialog', () => {
    it('names what was refused and dismisses it', async () => {
        const execute = vi.fn();
        powerSyncDbRef.value = { execute } as never;
        uploadNotices.value = [notice];
        isUploadNoticesDialogOpen.value = true;
        const wrapper = mount(AppUploadNoticesDialog, { global: { plugins: [[Quasar, quasarOptions], i18n] } });
        await flushPromises();

        const item = document.querySelector('[role="listitem"]');
        expect(item?.textContent).toContain('Sam');
        expect(item?.textContent).toContain('Passenger · Change refused');
        expect(item?.textContent).toMatch(/Lake tour · Jul 1, 2026, 10:15/);
        expect(item?.textContent).toContain('Booking: Julie Roy');
        expect(item?.textContent).toContain('Already arrived.');

        document.querySelector<HTMLElement>('[aria-label="Dismiss: Passenger, Sam"]')?.click();
        expect(execute).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM upload_notices'), [notice.id]);
        wrapper.unmount();
    });

    it('does not call a change saved with a warning refused', async () => {
        uploadNotices.value = [
            { ...notice, outcome: 'warning', op: 'PUT', reasons: ['This booking had been cancelled.'] },
        ];
        isUploadNoticesDialogOpen.value = true;
        const wrapper = mount(AppUploadNoticesDialog, { global: { plugins: [[Quasar, quasarOptions], i18n] } });
        await flushPromises();

        const item = document.querySelector('[role="listitem"]');
        expect(item?.textContent).toContain('Passenger · Saved with a warning');
        expect(item?.textContent).toContain('This booking had been cancelled.');
        expect(item?.textContent).not.toMatch(/refused/i);
        wrapper.unmount();
    });

    it.each([
        ['kept', 'kept'],
        ['kept, noted by an older version,', 'warning'],
    ] as const)('does not call the deletion of a departure that was %s saved', async (_case, outcome) => {
        uploadNotices.value = [
            { ...notice, outcome, entity_type: 'voyages', op: 'DELETE', name: '', reasons: ['Guests had boarded.'] },
        ];
        isUploadNoticesDialogOpen.value = true;
        const wrapper = mount(AppUploadNoticesDialog, { global: { plugins: [[Quasar, quasarOptions], i18n] } });
        await flushPromises();

        expect(document.querySelector('[role="listitem"]')?.textContent).toMatch(
            /^Departure.*Not deleted.*Guests had boarded\..*Kept on /,
        );
        expect(document.querySelector('[role="dialog"]')?.textContent).not.toMatch(/are saved|saved (on|with)/i);
        wrapper.unmount();
    });
});

describe('visibleBlock', () => {
    const block = { since: '2026-07-01T14:00:00Z', serverAnswered: true };

    beforeEach(() => {
        outboxPendingCount.value = 3;
        publishSyncHealthSnapshot({ browserOnline: true });
        uploadQueueBlock.value = block;
    });

    afterEach(() => {
        outboxPendingCount.value = 0;
        uploadQueueBlock.value = null;
        resetSyncHealthSnapshot();
    });

    it('shows while the server fails on a queue', () => {
        expect(useUploadNotices().visibleBlock.value).toEqual(block);
    });

    it.each([
        ['the browser is offline', () => publishSyncHealthSnapshot({ browserOnline: false })],
        ['the server was not reached', () => (uploadQueueBlock.value = { ...block, serverAnswered: false })],
        ['nothing waits', () => (outboxPendingCount.value = 0)],
    ])('is hidden when %s', (_reason, change) => {
        change();

        expect(useUploadNotices().visibleBlock.value).toBeNull();
    });
});
