import { flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ isSignedIn: true }));

vi.mock('../../store/auth.store', () => ({
    useAuthStore: () => ({
        initialize: async () => {},
        fetchSetupStatus: async () => {},
        installRequired: false,
        canAccessProtectedRoute: () => auth.isSignedIn,
    }),
}));
vi.mock('../../models/model.registry', () => ({ bootstrapDomainModels: vi.fn() }));
vi.mock('../../powersync/app-powersync.runtime', () => ({ setActiveProgramId: vi.fn() }));
vi.mock('../../layouts/AppProgramScopeLayout.vue', () => ({ default: {} }));
vi.mock('../../layouts/AppProgramControlContextLayout.vue', () => ({ default: {} }));
vi.mock('../../pages/AppProgramControlPanelPage.vue', () => ({ default: {} }));
vi.mock('../../pages/AppProgramsPage.vue', () => ({ default: {} }));
vi.mock('../../pages/AppLoginPage.vue', () => ({ default: {} }));
vi.mock('../../pages/AppProfilePage.vue', () => {
    throw new Error('Failed to fetch dynamically imported module');
});

import { setActiveProgramId } from '../../powersync/app-powersync.runtime';
import router from '../../router';

const controlPanel = '/programs/p1/control-context/control';

describe('old check-in context links', () => {
    beforeEach(() => {
        auth.isSignedIn = true;
    });

    it.each([
        ['/programs/p1/checkin-context/checkin', controlPanel],
        ['/programs/p1/checkin-context', controlPanel],
        ['/programs/p1/checkin-context/', controlPanel],
        [
            '/programs/p1/checkin-context/checkin?date=2026-08-01&finishedTrips=1&unknown=x',
            `${controlPanel}?date=2026-08-01&finishedTrips=1`,
        ],
    ])('opens the control panel of the same program for %s', async (oldLink, expected) => {
        await router.push(oldLink);

        expect(router.currentRoute.value.fullPath).toBe(expected);
    });

    it('leaves no history entry that would redirect again on Back', async () => {
        await router.push('/programs');
        await router.push('/programs/p1/checkin-context/checkin');
        expect(router.currentRoute.value.name).toBe('programs.control');

        const isBack = new Promise<void>((resolve) => {
            const stop = router.afterEach(() => {
                stop();
                resolve();
            });
        });
        router.back();
        await isBack;
        await flushPromises();

        expect(router.currentRoute.value.fullPath).toBe('/programs');
    });

    it('asks for the sign-in first, then for the control panel', async () => {
        auth.isSignedIn = false;

        await router.push('/programs/p1/checkin-context/checkin?date=2026-08-01');

        expect(router.currentRoute.value.name).toBe('login');
        expect(router.currentRoute.value.query.redirect).toBe(`${controlPanel}?date=2026-08-01`);
    });
});

describe('the program whose data are synced', () => {
    it('follows the page that opens, and stays when the script of the next page is missing', async () => {
        auth.isSignedIn = true;
        await router.push('/programs');
        expect(setActiveProgramId).toHaveBeenLastCalledWith('');
        await router.push(controlPanel);
        expect(setActiveProgramId).toHaveBeenLastCalledWith('p1');

        await expect(router.push('/profile')).rejects.toThrow();

        expect(router.currentRoute.value.path).toBe(controlPanel);
        expect(setActiveProgramId).toHaveBeenLastCalledWith('p1');
    });
});
