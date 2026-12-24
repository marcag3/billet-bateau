import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createCollection, localOnlyCollectionOptions } from '@tanstack/db';
import { defineComponent, nextTick, ref, shallowRef } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { useControlDayDateRoute } from '../../composables/useControlDayDateRoute';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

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

let router: Router;

async function mountDay(url = '/toronto') {
    let day!: ReturnType<typeof useControlDayDateRoute>;
    router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/:programId', component: {} }],
    });
    await router.push(url);
    mount(
        defineComponent({
            setup() {
                day = useControlDayDateRoute();
                return () => null;
            },
        }),
        { global: { plugins: [router] } },
    );
    await flushPromises();
    return day;
}

function currentUrl(): string {
    return router.currentRoute.value.fullPath;
}

async function goBack() {
    router.back();
    await flushPromises();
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
        programs.value = programsCollection();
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
        await flushPromises();
        expect(day.selectedDateYmd.value).toBe('2026-06-16');
        expect(currentUrl()).toBe('/toronto?date=2026-06-16');

        day.goToday();
        await flushPromises();
        expect(day.selectedDateYmd.value).toBe('2026-06-15');
        expect(currentUrl()).toBe('/toronto');
    });

    it('uses the default timezone for a program without one', async () => {
        expect((await mountDay('/none')).selectedDateYmd.value).toBe('2026-06-15');
    });

    it('corrects today once the program is loaded, and keeps a chosen date', async () => {
        programs.value = null;
        const day = await mountDay('/tokyo');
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

    it('opens the day and the filters of the address', async () => {
        const day = await mountDay('/toronto?date=2026-06-10&allDates=1&finishedTrips=1');

        expect(day.selectedDateYmd.value).toBe('2026-06-10');
        expect(day.showAllDates.value).toBe(true);
        expect(day.showFinishedTrips.value).toBe(true);
    });

    it('moves to the new day at midnight in Toronto, unless another date was chosen', async () => {
        const day = await mountDay();

        await advanceClockTo('2026-06-16T03:59:50.000Z');
        expect(day.selectedDateYmd.value).toBe('2026-06-15');
        await advanceClockTo('2026-06-16T04:00:10.000Z');
        expect(day.selectedDateYmd.value).toBe('2026-06-16');
        expect(currentUrl()).toBe('/toronto');

        day.goPrevDay();
        await flushPromises();
        await advanceClockTo('2026-06-17T04:00:10.000Z');
        expect(day.selectedDateYmd.value).toBe('2026-06-15');
    });

    it('goes back through the chosen days, one by one', async () => {
        const day = await mountDay('/toronto?date=2026-06-10');
        day.goNextDay();
        await flushPromises();
        day.goNextDay();
        await flushPromises();
        expect(day.selectedDateYmd.value).toBe('2026-06-12');

        await goBack();
        expect(day.selectedDateYmd.value).toBe('2026-06-11');
        await goBack();
        expect(day.selectedDateYmd.value).toBe('2026-06-10');
    });

    it('adds no history entry for a filter or for the day already shown', async () => {
        const day = await mountDay('/toronto?date=2026-06-14');
        day.goNextDay();
        await flushPromises();
        day.showFinishedTrips.value = true;
        await flushPromises();
        day.showAllDates.value = true;
        await flushPromises();
        day.showAllDates.value = false;
        await flushPromises();
        day.goToday();
        await flushPromises();
        expect(currentUrl()).toBe('/toronto?finishedTrips=1');

        await goBack();
        expect(currentUrl()).toBe('/toronto?date=2026-06-14');
    });

    it('keeps the filters and the other parameters when the day changes', async () => {
        const day = await mountDay('/toronto?tab=list&finishedTrips=1&allDates=1&date=2026-06-10');

        day.selectedDateYmd.value = '2026-06-11';
        await flushPromises();

        expect(router.currentRoute.value.query).toEqual({
            tab: 'list',
            finishedTrips: '1',
            date: '2026-06-11',
        });
    });

    it('shows the today of the other program when the address changes program', async () => {
        vi.setSystemTime('2026-06-16T05:00:00.000Z');
        const day = await mountDay('/toronto?date=2026-06-20');
        expect(day.selectedDateYmd.value).toBe('2026-06-20');

        await router.push('/vancouver');
        await flushPromises();
        expect(day.selectedDateYmd.value).toBe('2026-06-15');
    });
});
