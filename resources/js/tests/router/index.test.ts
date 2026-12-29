import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useRoute } from 'vue-router';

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
vi.mock('../../powersync/app-powersync.runtime', async () => await import('../../powersync/powersync-runtime-state'));
vi.mock('../../layouts/AppProgramScopeLayout.vue', () => ({ default: {} }));
vi.mock('../../layouts/AppProgramControlContextLayout.vue', () => ({ default: {} }));
vi.mock('../../pages/AppProgramControlPanelPage.vue', () => ({ default: {} }));
vi.mock('../../pages/AppProgramsPage.vue', () => ({ default: {} }));
vi.mock('../../pages/AppLoginPage.vue', () => ({ default: {} }));
vi.mock('../../pages/AppForgotPasswordPage.vue', () => ({ default: {} }));
vi.mock('../../pages/AppResetPasswordPage.vue', () => ({ default: {} }));
vi.mock('../../pages/AppProfilePage.vue', () => {
    throw new Error('Failed to fetch dynamically imported module');
});

import { activeProgramIdRef } from '../../powersync/powersync-runtime-state';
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

/** On a shared tablet, someone signs in or resets their password while the session of the person before is still open. */
it.each(['/login', '/login?error=google_account_not_found', '/forgot-password', '/reset-password?token=t&email=luc@example.com'])(
    'opens %s over an open session, rather than the app of the person before',
    async (address) => {
        auth.isSignedIn = true;
        await router.push('/programs');

        await router.push(address);

        expect(router.currentRoute.value.fullPath).toBe(address);
    },
);

it('leads from the setup of an installed app to the sign-in page, not to the app of the person before', async () => {
    auth.isSignedIn = true;
    await router.push('/programs');

    await router.push('/setup');

    expect(router.currentRoute.value.name).toBe('login');
});

describe('the program whose data are synced', () => {
    beforeEach(() => {
        auth.isSignedIn = true;
    });

    it('follows the page that opens, and stays when the script of the next page is missing', async () => {
        await router.push('/programs');
        expect(activeProgramIdRef.value).toBe('');
        await router.push(controlPanel);
        expect(activeProgramIdRef.value).toBe('p1');

        await expect(router.push('/profile')).rejects.toThrow();

        expect(router.currentRoute.value.path).toBe(controlPanel);
        expect(activeProgramIdRef.value).toBe('p1');
    });

    it('changes with the address: no page ever renders with the program of another one', async () => {
        await router.push('/programs');
        const renders: string[] = [];
        const wrapper = mount(
            {
                setup() {
                    const route = useRoute();

                    return () => {
                        renders.push(`address ${route.params.programId ?? 'none'}, data ${activeProgramIdRef.value || 'none'}`);

                        return null;
                    };
                },
            },
            { global: { plugins: [router] } },
        );

        for (const address of [controlPanel, '/programs/p2/control-context/control', '/programs', controlPanel]) {
            await router.push(address);
            await flushPromises();
        }
        router.back();
        await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/programs'));
        await flushPromises();
        await router.push(controlPanel);
        await flushPromises();
        // Signing out, which closes the program too.
        auth.isSignedIn = false;
        await router.push('/login');
        await flushPromises();
        wrapper.unmount();

        expect(renders).toEqual([
            'address none, data none',
            'address p1, data p1',
            'address p2, data p2',
            'address none, data none',
            'address p1, data p1',
            'address none, data none',
            'address p1, data p1',
            'address none, data none',
        ]);
    });
});
