import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createCollection, localOnlyCollectionOptions } from '@tanstack/db';
import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, nextTick, reactive, ref, shallowRef } from 'vue';
import { useControlDayDateRoute } from '../../composables/useControlDayDateRoute';

const mocks = vi.hoisted(() => ({
    context: {} as Record<string, unknown>,
    route: {} as { params: { programId: string }; query: Record<string, string> },
}));

vi.mock('vue-router', () => ({ useRoute: () => mocks.route }));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => mocks.context,
}));

function programsCollection() {
    return createCollection(
        localOnlyCollectionOptions({
            getKey: (row: { id: string; timezone: string | null }) => row.id,
            initialData: [
                { id: 'toronto', timezone: 'America/Toronto' },
                { id: 'vancouver', timezone: 'America/Vancouver' },
                { id: 'tokyo', timezone: 'Asia/Tokyo' },
                { id: 'none', timezone: null },
            ],
        }),
    );
}

const programs = shallowRef<ReturnType<typeof programsCollection> | null>(null);

async function mountDay() {
    let day!: ReturnType<typeof useControlDayDateRoute>;
    mount(
        defineComponent({
            setup() {
                day = useControlDayDateRoute();
                return () => null;
            },
        }),
    );
    await flushPromises();
    return day;
}

async function advanceClockTo(iso: string) {
    vi.advanceTimersByTime(Date.parse(iso) - Date.now());
    await nextTick();
}

enableAutoUnmount(afterEach);

describe('useControlDayDateRoute on a device in Tokyo', () => {
    beforeEach(() => {
        vi.stubEnv('TZ', 'Asia/Tokyo');
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        // June 16, 11:30 in Tokyo; June 15, 22:30 in Toronto; June 15, 19:30 in Vancouver.
        vi.setSystemTime('2026-06-16T02:30:00.000Z');
        setActivePinia(createPinia());
        programs.value = programsCollection();
        mocks.route = reactive({ params: { programId: 'toronto' }, query: {} });
        mocks.context = { activeProgramIdRef: ref('toronto'), collections: { programs } };
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
    });

    it('opens on today in Toronto and comes back to it', async () => {
        const day = await mountDay();
        expect(day.selectedDateYmd.value).toBe('2026-06-15');

        day.goNextDay();
        expect(day.selectedDateYmd.value).toBe('2026-06-16');

        day.goToday();
        expect(day.selectedDateYmd.value).toBe('2026-06-15');
    });

    it('uses the default timezone for a program without one', async () => {
        mocks.route.params.programId = 'none';

        expect((await mountDay()).selectedDateYmd.value).toBe('2026-06-15');
    });

    it('corrects today once the program is loaded, and keeps a chosen date', async () => {
        mocks.route.params.programId = 'tokyo';
        programs.value = null;
        const day = await mountDay();
        expect(day.selectedDateYmd.value).toBe('2026-06-15');

        programs.value = programsCollection();
        await flushPromises();
        expect(day.selectedDateYmd.value).toBe('2026-06-16');

        programs.value = null;
        day.selectedDateYmd.value = '2026-06-20';
        programs.value = programsCollection();
        await flushPromises();
        expect(day.selectedDateYmd.value).toBe('2026-06-20');
    });

    it('keeps the date of the address', async () => {
        mocks.route.query.date = '2026-06-10';

        expect((await mountDay()).selectedDateYmd.value).toBe('2026-06-10');
    });

    it('moves to the new day at midnight in Toronto, unless another date was chosen', async () => {
        const day = await mountDay();

        await advanceClockTo('2026-06-16T03:59:50.000Z');
        expect(day.selectedDateYmd.value).toBe('2026-06-15');
        await advanceClockTo('2026-06-16T04:00:10.000Z');
        expect(day.selectedDateYmd.value).toBe('2026-06-16');

        day.goPrevDay();
        await advanceClockTo('2026-06-17T04:00:10.000Z');
        expect(day.selectedDateYmd.value).toBe('2026-06-15');
    });

    it('gives each program its own today and its own chosen date', async () => {
        vi.setSystemTime('2026-06-16T05:00:00.000Z');
        const day = await mountDay();
        expect(day.selectedDateYmd.value).toBe('2026-06-16');
        day.selectedDateYmd.value = '2026-06-20';

        mocks.route.params.programId = 'vancouver';
        await flushPromises();
        expect(day.selectedDateYmd.value).toBe('2026-06-15');

        mocks.route.params.programId = 'toronto';
        await flushPromises();
        expect(day.selectedDateYmd.value).toBe('2026-06-20');
    });
});
