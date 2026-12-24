/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/vanillajs" />

import "vue-router";

declare module "vue-router" {
    interface RouteMeta {
        /** Guest-only or auth-only flags use consistent naming. */
        requiresAuth?: boolean;
        guestOnly?: boolean;
        /** Program-scoped sync + workspace shell. */
        requiresSelectedProgram?: boolean;
        /** PowerSync streams that must finish before page content is shown. */
        syncStreams?: Array<"user_scope" | "program_scope">;
        /** Edit / Control / Check-in shell under a program. */
        programContext?: "edit" | "control" | "checkin";
    }
}

// `checkUnknownProps` (tsconfig.typecheck.json) refuses a prop that a component does not declare. These are
// the HTML attributes that our components pass on to their element.
declare module "vue" {
    interface ComponentCustomProps {
        role?: string;
    }
}

declare module "quasar" {
    interface QInputProps {
        autocomplete?: string;
        max?: string | number;
        min?: string | number;
        placeholder?: string;
        rows?: string | number;
        /** Set by `v-model.trim` and `v-model.number`. */
        modelModifiers?: { trim?: true; number?: true };
    }

    interface QIconProps {
        title?: string;
    }

    interface QCardProps {
        tabindex?: string | number;
    }

    interface QCardSectionProps {
        tabindex?: string | number;
    }
}

declare module "*.vue" {
    import type { DefineComponent } from "vue";
    const component: DefineComponent<
        Record<string, unknown>,
        Record<string, unknown>,
        unknown
    >;
    export default component;
}
