import {
    createRouter,
    createWebHistory,
    type RouteRecordRaw,
} from "vue-router";
import { bootstrapDomainModels } from "../models/model.registry";
import { setActiveProgramId } from "../powersync/app-powersync.runtime";
import { useAuthStore } from "../store/auth.store";
import { controlContextNamedRoute } from "../utilities/control-context-route";

const scopedProgramMeta = {
    requiresAuth: true,
    requiresSelectedProgram: true,
} as const;

const programScopeChildren: RouteRecordRaw[] = [
    {
        path: "",
        meta: {
            ...scopedProgramMeta,
        },
        redirect: (to) => ({
            name: "boats.list",
            params: { programId: String(to.params.programId ?? "") },
        }),
    },
    {
        path: "edit-context",
        component: () => import("../layouts/AppProgramEditContextLayout.vue"),
        meta: {
            ...scopedProgramMeta,
            programContext: "edit",
        },
        children: [
            {
                path: "",
                meta: scopedProgramMeta,
                redirect: (to) => ({
                    name: "boats.list",
                    params: { programId: String(to.params.programId ?? "") },
                }),
            },
            {
                path: "boats/create",
                name: "boats.create",
                component: () => import("../pages/AppBoatCreatePage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "boats/:boatId/edit",
                name: "boats.edit",
                component: () => import("../pages/AppBoatEditPage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "boats",
                name: "boats.list",
                component: () => import("../pages/AppBoatsPage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "guides",
                name: "guides.list",
                component: () => import("../pages/AppGuidesPage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "products",
                name: "products.list",
                component: () => import("../pages/AppProductsPage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "trips/calendar",
                redirect: (to) => ({
                    name: "trips",
                    params: { programId: String(to.params.programId ?? "") },
                    query: { ...to.query },
                }),
            },
            {
                path: "trips",
                name: "trips",
                component: () => import("../pages/AppTripsPage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "template-days/create",
                name: "template-days.create",
                component: () =>
                    import("../pages/AppTemplateDayCreatePage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "template-days/:templateDayId/edit",
                name: "template-days.edit",
                component: () => import("../pages/AppTemplateDayEditPage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "template-days",
                name: "template-days.list",
                component: () => import("../pages/AppTemplateDaysPage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "ticket-types",
                name: "ticket-types.list",
                component: () => import("../pages/AppTicketTypesPage.vue"),
                meta: scopedProgramMeta,
            },

            {
                path: "edit",
                name: "programs.edit",
                component: () => import("../pages/AppProgramEditPage.vue"),
                meta: {
                    ...scopedProgramMeta,
                    syncStreams: ["user_scope"],
                },
            },
            {
                path: "members",
                name: "programs.members",
                component: () => import("../pages/AppProgramMembersPage.vue"),
                meta: {
                    ...scopedProgramMeta,
                    syncStreams: ["user_scope"],
                },
            },
        ],
    },
    {
        path: "control-context",
        component: () =>
            import("../layouts/AppProgramControlContextLayout.vue"),
        meta: {
            ...scopedProgramMeta,
            programContext: "control",
        },
        children: [
            {
                path: "",
                meta: scopedProgramMeta,
                redirect: (to) => ({
                    name: "programs.control",
                    params: { programId: String(to.params.programId ?? "") },
                    query: to.query,
                }),
            },
            {
                path: "control",
                name: "programs.control",
                component: () =>
                    import("../pages/AppProgramControlPanelPage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "voyages/create",
                name: "control.voyages.create",
                component: () =>
                    import("../pages/AppControlVoyageCreatePage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "voyages/:voyageId/edit",
                name: "control.voyages.edit",
                component: () =>
                    import("../pages/AppControlVoyageEditPage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "voyages",
                name: "control.voyages.list",
                component: () =>
                    import("../pages/AppControlVoyagesPage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "attendance",
                name: "control.attendance",
                component: () =>
                    import("../pages/AppControlAttendancePage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "bookings/create",
                name: "control.bookings.create",
                component: () =>
                    import("../pages/AppControlBookingCreatePage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "bookings/:bookingId/edit",
                name: "control.bookings.edit",
                component: () =>
                    import("../pages/AppControlBookingEditPage.vue"),
                meta: scopedProgramMeta,
            },
            {
                path: "bookings",
                name: "control.bookings.list",
                component: () =>
                    import("../pages/AppControlBookingsPage.vue"),
                meta: scopedProgramMeta,
            },
        ],
    },
    // Old links: check-in happens in the control panel.
    {
        path: "checkin-context/:rest(.*)*",
        redirect: (to) => controlContextNamedRoute(to, "programs.control"),
    },
];

const routes: RouteRecordRaw[] = [
    {
        path: "/setup",
        name: "setup",
        component: () => import("../pages/AppSetupPage.vue"),
        meta: {
            guestOnly: true,
        },
    },
    {
        path: "/login",
        name: "login",
        component: () => import("../pages/AppLoginPage.vue"),
        meta: {
            guestOnly: true,
        },
    },
    {
        path: "/forgot-password",
        name: "forgot-password",
        component: () => import("../pages/AppForgotPasswordPage.vue"),
        meta: {
            guestOnly: true,
        },
    },
    {
        path: "/reset-password",
        name: "reset-password",
        component: () => import("../pages/AppResetPasswordPage.vue"),
        meta: {
            guestOnly: true,
        },
    },
    {
        path: "/",
        redirect: "/programs",
    },
    {
        path: "/programs/new",
        name: "programs.create",
        component: () => import("../pages/AppProgramCreatePage.vue"),
        meta: {
            requiresAuth: true,
        },
    },
    {
        path: "/programs/:programId",
        component: () => import("../layouts/AppProgramScopeLayout.vue"),
        meta: {
            requiresAuth: true,
        },
        children: programScopeChildren,
    },
    {
        path: "/programs",
        name: "programs.list",
        component: () => import("../pages/AppProgramsPage.vue"),
        meta: {
            requiresAuth: true,
            syncStreams: ["user_scope"],
        },
    },
    {
        path: "/profile",
        name: "profile",
        component: () => import("../pages/AppProfilePage.vue"),
        meta: {
            requiresAuth: true,
        },
    },
    {
        path: "/confirm-email/:token",
        name: "profile.confirmEmail",
        component: () => import("../pages/AppConfirmEmailPage.vue"),
        meta: {
            requiresAuth: true,
        },
    },
    {
        path: "/invite/:token",
        name: "programs.inviteAccept",
        component: () => import("../pages/AppProgramInviteAcceptPage.vue"),
        meta: {
            requiresAuth: false,
        },
    },
    {
        path: "/:pathMatch(.*)*",
        name: "not-found",
        component: () => import("../pages/AppNotFoundPage.vue"),
    },
];

const router = createRouter({
    history: createWebHistory("/app"),
    routes,
});

router.beforeEach(async (to) => {
    const authStore = useAuthStore();

    await authStore.initialize();
    await authStore.fetchSetupStatus();

    if (authStore.installRequired === true && to.name !== "setup") {
        return { name: "setup" };
    }

    if (authStore.installRequired === false && to.name === "setup") {
        if (authStore.canAccessProtectedRoute()) {
            return { name: "programs.list" };
        }

        return { name: "login" };
    }

    const requiresAuth = to.meta.requiresAuth === true;
    const guestOnly = to.meta.guestOnly === true;

    if (guestOnly && authStore.canAccessProtectedRoute()) {
        return { name: "programs.list" };
    }

    if (!requiresAuth) {
        return true;
    }

    if (authStore.canAccessProtectedRoute()) {
        const needsProgram = to.matched.some(
            (r) => r.meta.requiresSelectedProgram === true,
        );
        if (needsProgram) {
            const programId = String(to.params.programId ?? "").trim();
            if (programId.length === 0) {
                return { name: "programs.list" };
            }
        }

        void bootstrapDomainModels();

        return true;
    }

    return {
        name: "login",
        query: {
            redirect: to.fullPath,
        },
    };
});

/**
 * The only place that chooses the program whose data are synced, in the same tick as the route: a page that leaves would
 * otherwise show empty lists. A navigation that fails, as when the script of the page is missing, keeps both.
 */
router.afterEach((to, _from, failure) => {
    if (failure === undefined) {
        setActiveProgramId(
            to.meta.requiresSelectedProgram === true ? String(to.params.programId) : "",
        );
    }
});

export default router;
