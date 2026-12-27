import { toTypedSchema } from "@vee-validate/zod";
import { z } from "zod";
import {
    coerceStringInput,
    zRequiredTrimmedString,
    zRequiredWholeNumber,
} from "../../validation/zod-fields";

export type Translator = (key: string) => string;

const optionalIdSchema = z.preprocess(
    (v) => (v == null || v === "" ? null : String(v)),
    z.string().nullable(),
);

function createProductUpsertFormZodSchema(t: Translator) {
    return z.object({
        name: zRequiredTrimmedString(t("productsList.nameRequired")),
        description: z.preprocess(coerceStringInput, z.string().trim()),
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
