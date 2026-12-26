import { beforeEach, describe, expect, test, vi } from "vitest";
import {
    announceUploadNotices,
    parseUploadResults,
    rejectedUploadResults,
} from "../../powersync/upload-results";
import { isUploadNoticesDialogOpen } from "../../powersync/upload-notices";

vi.mock("quasar", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    Notify: {
        create: vi.fn(),
    },
}));

import { Notify } from "quasar";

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

describe("rejectedUploadResults", () => {
    test("filters rejected entries only", () => {
        const results = rejectedUploadResults([
            {
                id: "01H1",
                type: "programs",
                op: "PUT",
                status: "applied",
            },
            {
                id: "01H2",
                type: "boats",
                op: "PUT",
                status: "rejected",
                errors: { capacity: ["Required"] },
            },
        ]);

        expect(results).toHaveLength(1);
        expect(results[0]?.id).toBe("01H2");
    });
});

describe("announceUploadNotices", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        isUploadNoticesDialogOpen.value = false;
    });

    test("counts the refused writes and opens their list", () => {
        const rejected = {
            id: "01H2",
            type: "voyage_guide",
            op: "PUT",
            status: "rejected" as const,
        };

        announceUploadNotices([
            rejected,
            { ...rejected, status: "applied" },
            { ...rejected, id: "01H3" },
        ]);

        expect(Notify.create).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ message: "2 changes were refused" }),
        );
        const [{ actions }] = vi.mocked(Notify.create).mock.calls[0] as [
            { actions: { handler: () => void }[] },
        ];
        actions[0]?.handler();
        expect(isUploadNoticesDialogOpen.value).toBe(true);
    });

    test("counts the writes accepted with a warning apart", () => {
        const [applied] = parseUploadResults({
            results: [
                {
                    id: "01H1",
                    type: "passengers",
                    op: "PUT",
                    status: "applied",
                    warnings: ["This booking had been cancelled."],
                },
            ],
        });

        announceUploadNotices([applied!]);

        expect(Notify.create).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                type: "warning",
                message: "1 change was saved with a warning",
            }),
        );
    });

    test("does nothing when all entries were applied without a warning", () => {
        announceUploadNotices([
            {
                id: "01H1",
                type: "programs",
                op: "PUT",
                status: "applied",
            },
        ]);

        expect(Notify.create).not.toHaveBeenCalled();
    });
});
