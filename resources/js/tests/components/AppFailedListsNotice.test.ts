import { mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, expect, it, vi } from 'vitest';
import { nextTick, shallowRef } from 'vue';
import AppFailedListsNotice from '../../components/molecules/AppFailedListsNotice.vue';
import { quasarOptions } from '../../quasar.options';
import { i18n } from '../../utilities/i18n';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

afterEach(() => {
    vi.unstubAllGlobals();
});

it('says what to do while a list could not load, and leaves once it loads', async () => {
    const failedLists = shallowRef<ReadonlySet<string>>(new Set());
    mocks.context = { failedLists };
    const wrapper = mount(AppFailedListsNotice, { global: { plugins: [[Quasar, quasarOptions], i18n] } });
    expect(wrapper.text()).toBe('');

    failedLists.value = new Set(['trips', 'boats']);
    await nextTick();
    const alert = wrapper.get('[role="alert"]').text();
    expect(alert).toContain('Some data on this device could not load.');
    expect(alert).toContain('Reload the app');
    expect(alert).toContain('Do not clear the browser data');

    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    await wrapper.get('button').trigger('click');
    expect(reload).toHaveBeenCalledOnce();

    failedLists.value = new Set();
    await nextTick();
    expect(wrapper.text()).toBe('');
});
