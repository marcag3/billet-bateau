import { toTypedSchema } from "@vee-validate/zod";
import { z } from "zod";
import {
    coerceStringInput,
    NAME_MAX_LENGTH,
    zRequiredName,
    zRequiredWholeNumber,
} from "../../validation/zod-fields";

export type Translator = (key: string, named?: Record<string, unknown>) => string;

/** Same limit as the server. */
const DESCRIPTION_MAX_LENGTH = 65535;

const optionalIdSchema = z.preprocess(
    (v) => (v == null || v === "" ? null : String(v)),
    z.string().nullable(),
);

function createProductUpsertFormZodSchema(t: Translator) {
    return z.object({
        name: zRequiredName(t("productsList.nameRequired"), t("common.tooLong", { max: NAME_MAX_LENGTH })),
        description: z.preprocess(
            coerceStringInput,
            z.string().trim().max(DESCRIPTION_MAX_LENGTH, t("common.tooLong", { max: DESCRIPTION_MAX_LENGTH })),
        ),
        capacity: zRequiredWholeNumber(
            1,
            t("productsList.capacityRequired"),
            t("common.wholeNumberFromOne"),
        ),
        boatTypeId: optionalIdSchema,
        waterRouteId: optionalIdSchema,
    });
}

export type ProductUpsertFormValues = z.infer<
    ReturnType<typeof createProductUpsertFormZodSchema>
>;

export function createEmptyProductUpsertFormValues(): ProductUpsertFormValues {
    return {
        name: "",
        description: "",
        capacity: null,
        boatTypeId: null,
        waterRouteId: null,
    };
}

export function createProductUpsertFormSchema(t: Translator) {
    return toTypedSchema(createProductUpsertFormZodSchema(t));
}
