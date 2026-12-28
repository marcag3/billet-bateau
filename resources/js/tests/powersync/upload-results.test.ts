import { describe, expect, test } from "vitest";
import { parseUploadResults } from "../../powersync/upload-results";

describe("parseUploadResults", () => {
    test("parses applied and rejected entries", () => {
        const results = parseUploadResults({
            ok: true,
            results: [
                {
                    id: "01H1",
                    type: "programs",
                    op: "PUT",
                    status: "applied",
                },
                {
                    id: "01H2",
                    type: "voyage_guide",
                    op: "PUT",
                    status: "rejected",
                    errors: {
                        guide_id: ["The selected guide id is invalid."],
                    },
                },
            ],
        });

        expect(results).toHaveLength(2);
        expect(results[0]).toMatchObject({ status: "applied", warnings: [] });
        expect(results[1]?.status).toBe("rejected");
        expect(results[1]?.errors?.guide_id?.[0]).toBe(
            "The selected guide id is invalid.",
        );
    });

    test("returns empty array when results are missing", () => {
        expect(parseUploadResults({ ok: true })).toEqual([]);
    });
});
