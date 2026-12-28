import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import { useDayTripsActions } from '../../composables/useDayTripsActions';
import type { ConfirmDialogOptions } from '../../composables/useConfirmDialog';
import { localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({
    collections: {} as Record<string, { value: unknown }>,
    notify: vi.fn(),
    push: vi.fn(),
    confirm: vi.fn(),
}));

/** The key, then what it is about: « tripsCalendar.prev(date=…) ». */
const translate = vi.hoisted(() => (key: string, params?: Record<string, unknown>) =>
    params === undefined ? key : `${key}(${Object.entries(params).map(([name, value]) => `${name}=${value}`).join(' ')})`,
);

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({ t: translate }),
}));
vi.mock('vue-router', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('quasar', async (importOriginal) => ({
    ...(await importOriginal<typeof import('quasar')>()),
    useQuasar: () => ({ notify: mocks.notify }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext({ collections: mocks.collections }),
}));
vi.mock('../../composables/useConfirmDialog', () => ({
    useConfirmDialog: () => ({ confirm: mocks.confirm }),
}));

type Row = { id: string } & Record<string, unknown>;

const DATE = '2026-07-01';
const TEMPLATE_DAY = { id: 'template-day-1', name: 'Busy day' };

function setUp({ slots = [], trips: tripRows = [] }: { slots?: Record<string, unknown>[]; trips?: Row[] }) {
    const trips = localCollection<Row>(tripRows);
    mocks.collections = {
        trips: shallowRef(trips),
        products: shallowRef(localCollection<Row>([{ id: 'product-1', program_id: 'program-1' }])),
        bookings: shallowRef(localCollection<Row>()),
        template_day_slots: shallowRef(
            localCollection<Row>(
                slots.map((slot, index) => ({
                    id: `slot-${index}`,
                    template_day_id: TEMPLATE_DAY.id,
                    product_id: 'product-1',
                    sort_order: index,
                    ticket_setup: null,
                    ...slot,
                })),
            ),
        ),
    };
    const programId = ref('program-1');
    const timezone = ref('America/Toronto');

    return {
        trips,
        openOtherProgram: () => {
            programId.value = 'program-2';
            timezone.value = 'Europe/Paris';
        },
        actions: useDayTripsActions({ programId, timezone, dateLocale: ref('en-CA'), dayLabel: (ymd) => `<${ymd}>` }),
    };
}

/** Makes a write fail when its first argument contains this text. */
function failWrites(trips: ReturnType<typeof setUp>['trips'], method: 'insert' | 'delete', text: string): void {
    const write = trips[method].bind(trips) as (...args: unknown[]) => unknown;
    vi.spyOn(trips, method).mockImplementation(((...args: unknown[]) => {
        if (JSON.stringify(args[0]).includes(text)) {
            throw new Error('Disk full');
        }
        return write(...args);
    }) as never);
}

const notice = () => {
    expect(mocks.notify).toHaveBeenCalledOnce();
    return mocks.notify.mock.calls[0][0];
};
/** The first of two: what was done, apart from what was not. */
const takeDone = () => {
    const [{ type, message }] = mocks.notify.mock.calls.shift() as [{ type: string; message: string }];
    expect(type).toBe('positive');
    return message;
};
const captionLines = () => notice().caption.replace(/[\u00a0\u202f]/g, ' ').split('\n');

beforeEach(() => {
    vi.clearAllMocks();
});

describe('the notice of an applied template day', () => {
    it('counts the trips created', async () => {
        const { actions } = setUp({ slots: [{ departure_time: '10:00:00' }, { departure_time: '11:00:00' }] });

        await actions.applyTemplateDay(TEMPLATE_DAY, DATE);

        expect(notice()).toEqual({ type: 'positive', message: 'tripsCalendar.applyTemplateDaySuccess(created=2)' });
    });

    it('names the times without a product, in order, and leads to the template day until it is closed', async () => {
        const { actions, openOtherProgram } = setUp({
            slots: [
                { departure_time: '15:30:00', product_id: 'deleted-product' },
                { departure_time: '10:00:00' },
                { departure_time: '09:00:00', product_id: null },
            ],
        });

        await actions.applyTemplateDay(TEMPLATE_DAY, DATE);

        expect(takeDone()).toBe('tripsCalendar.applyTemplateDaySuccess(created=1)');
        expect(notice()).toMatchObject({
            type: 'warning',
            timeout: 0,
            message: 'tripsCalendar.applyTemplateDaySkipped(date=<2026-07-01> skipped=2)',
        });
        expect(captionLines()).toEqual([
            'tripsCalendar.applyTemplateDayNoProduct(times=9:00 a.m., 3:30 p.m. name=Busy day)',
            'tripsCalendar.applyTemplateDayThenAddByHand',
        ]);

        openOtherProgram();
        notice().actions[0].handler();
        expect(mocks.push).toHaveBeenCalledWith({
            name: 'template-days.edit',
            params: { programId: 'program-1', templateDayId: 'template-day-1' },
        });
    });

    it('names the times that failed in the middle, apart from a missing product', async () => {
        const { actions, trips } = setUp({
            slots: [
                { departure_time: '12:00:00' },
                { departure_time: '10:00:00' },
                { departure_time: '11:00:00', product_id: null },
                { departure_time: '13:00:00' },
            ],
        });
        failWrites(trips, 'insert', 'T14:00');

        await actions.applyTemplateDay(TEMPLATE_DAY, DATE);

        expect(takeDone()).toBe('tripsCalendar.applyTemplateDaySuccess(created=2)');
        expect(notice().message).toContain('skipped=2');
        expect(captionLines()).toEqual([
            'tripsCalendar.applyTemplateDayNoProduct(times=11:00 a.m. name=Busy day)',
            'tripsCalendar.applyTemplateDayNotSaved(times=10:00 a.m.)',
            'tripsCalendar.applyTemplateDayThenAddByHand',
        ]);
    });

    it('offers to apply it again when no trip was created', async () => {
        const { actions, trips } = setUp({ slots: [{ departure_time: '10:00:00' }] });
        failWrites(trips, 'insert', 'T14:00');

        await actions.applyTemplateDay(TEMPLATE_DAY, DATE);

        expect(captionLines()).toEqual([
            'tripsCalendar.applyTemplateDayNotSaved(times=10:00 a.m.)',
            'tripsCalendar.applyTemplateDayThenApplyAgain',
        ]);
        expect(notice().actions).toHaveLength(1);
    });

    it('says that a template day has no slot', async () => {
        await setUp({}).actions.applyTemplateDay(TEMPLATE_DAY, DATE);

        expect(notice()).toEqual({ type: 'info', message: 'tripsCalendar.applyTemplateDayEmptySlots' });
    });

    it('says that it failed when the data is not ready', async () => {
        const { actions } = setUp({ slots: [{ departure_time: '10:00:00' }] });
        mocks.collections.trips.value = null;

        await actions.applyTemplateDay(TEMPLATE_DAY, DATE);

        expect(notice()).toEqual({ type: 'negative', message: 'tripsCalendar.applyTemplateDayErrorGeneric' });
    });

    it('creates every trip in the program of the click', async () => {
        const { actions, trips, openOtherProgram } = setUp({
            slots: [{ departure_time: '10:00:00' }, { departure_time: '11:00:00' }],
        });

        const applied = actions.applyTemplateDay(TEMPLATE_DAY, DATE);
        openOtherProgram();
        await applied;

        expect(trips.toArray.map((trip) => [trip.program_id, trip.scheduled_departure_at]).sort()).toEqual([
            ['program-1', '2026-07-01T14:00:00.000Z'],
            ['program-1', '2026-07-01T15:00:00.000Z'],
        ]);
    });
});

describe('clearing a day', () => {
    const trip = (id: string): Row => ({ id, scheduled_departure_at: '2026-07-01T14:00:00Z' });
    const clearable = (ids: string[]) => ({ ids, withVoyageCount: 0, bookedCount: 0 });

    /** What the click on the button of the dialog runs. */
    const accept = () => (mocks.confirm.mock.calls[0][0] as ConfirmDialogOptions).onOk('');

    it.each([null, clearable([])])('asks nothing without a trip to delete: %o', (nothing) => {
        setUp({}).actions.confirmClearDay(DATE, nothing);

        expect(mocks.confirm).not.toHaveBeenCalled();
    });

    it('deletes nothing before the answer, then counts what it deleted', async () => {
        const { actions, trips } = setUp({ trips: [trip('a'), trip('b')] });

        actions.confirmClearDay(DATE, clearable(['a', 'b']));
        expect(trips.size).toBe(2);
        await accept();

        expect(trips.size).toBe(0);
        expect(notice()).toEqual({ type: 'positive', message: 'tripsCalendar.clearTripsSuccess(count=2)' });
    });

    it('counts the deletions that failed', async () => {
        const { actions, trips } = setUp({ trips: [trip('a'), trip('b'), trip('c')] });
        failWrites(trips, 'delete', 'b');

        actions.confirmClearDay(DATE, clearable(['a', 'b', 'c']));
        await accept();

        expect(takeDone()).toBe('tripsCalendar.clearTripsSuccess(count=2)');
        expect(notice()).toEqual({ type: 'warning', message: 'tripsCalendar.clearTripsSomeFailed(count=1)' });
    });

    it('says that nothing is left to delete', async () => {
        const { actions } = setUp({});

        actions.confirmClearDay(DATE, clearable(['deleted-elsewhere']));
        await accept();

        expect(notice()).toEqual({ type: 'info', message: 'tripsCalendar.clearTripsNothingToDo' });
    });

    it('says that it failed when the data is not ready', async () => {
        const { actions } = setUp({ trips: [trip('a')] });

        actions.confirmClearDay(DATE, clearable(['a']));
        mocks.collections.trips.value = null;
        await accept();

        expect(notice()).toEqual({ type: 'negative', message: 'tripsCalendar.clearTripsError' });
    });
});
