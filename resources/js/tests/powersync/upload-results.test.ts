import { beforeEach, describe, expect, test, vi } from "vitest";
import {
    announceUploadNotices,
    parseUploadResults,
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

describe("announceUploadNotices", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        isUploadNoticesDialogOpen.value = false;
    });

    test("says how many changes were refused and opens their list", () => {
        announceUploadNotices({ rejected: 2, warning: 0, kept: 0 });

        expect(Notify.create).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                type: "negative",
                message: "2 changes were refused",
            }),
        );
        const [{ actions }] = vi.mocked(Notify.create).mock.calls[0] as [
            { actions: { handler: () => void }[] },
        ];
        actions[0]?.handler();
        expect(isUploadNoticesDialogOpen.value).toBe(true);
    });

    test("says apart how many changes were saved with a warning", () => {
        announceUploadNotices({ rejected: 0, warning: 1, kept: 0 });

        expect(Notify.create).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                type: "warning",
                message: "1 change was saved with a warning",
            }),
        );
    });

    test("says nothing without a notice", () => {
        announceUploadNotices({ rejected: 0, warning: 0, kept: 0 });

        expect(Notify.create).not.toHaveBeenCalled();
    });
});
