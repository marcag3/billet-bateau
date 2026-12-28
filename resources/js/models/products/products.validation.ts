import { toTypedSchema } from "@vee-validate/zod";
import { z } from "zod";
import {
    coerceStringInput,
    NAME_MAX_LENGTH,
    WHOLE_NUMBER_MAX,
    zRequiredName,
    zRequiredWholeNumber,
    zTrimmedString,
    type SavedNumbers,
} from "../../validation/zod-fields";

export type Translator = (key: string, named?: Record<string, unknown>) => string;

/** Same limit as the server. */
const DESCRIPTION_MAX_LENGTH = 65535;

const optionalIdSchema = z.preprocess(
    (v) => (v == null || v === "" ? null : String(v)),
    z.string().nullable(),
);

function createProductUpsertFormZodSchema(t: Translator, saved?: SavedNumbers<"capacity">) {
    return z.object({
        name: zRequiredName(t("productsList.nameRequired"), t("common.tooLong", { max: NAME_MAX_LENGTH })),
        description: z.preprocess(
            coerceStringInput,
            zTrimmedString().max(DESCRIPTION_MAX_LENGTH, t("common.tooLong", { max: DESCRIPTION_MAX_LENGTH })),
        ),
        capacity: zRequiredWholeNumber(
            1,
            t("productsList.capacityRequired"),
            t("common.wholeNumberFromOne"),
            t("common.tooLarge", { max: WHOLE_NUMBER_MAX }),
            () => saved?.()?.capacity,
        ),
        boatTypeId: optionalIdSchema,
        waterRouteId: optionalIdSchema,
    });
}

export type ProductUpsertFormValues = z.infer<
    ReturnType<typeof createProductUpsertFormZodSchema>
>;

/** What the form shows before someone fills it, or for a row without a capacity. */
export type ProductUpsertFormSeed = Omit<ProductUpsertFormValues, "capacity"> & { capacity: number | null };

export function createEmptyProductUpsertFormValues(): ProductUpsertFormSeed {
    return {
        name: "",
        description: "",
        capacity: null,
        boatTypeId: null,
        waterRouteId: null,
    };
}

export function createProductUpsertFormSchema(t: Translator, saved?: SavedNumbers<"capacity">) {
    return toTypedSchema(createProductUpsertFormZodSchema(t, saved));
}
