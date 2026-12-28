import { Notify } from "quasar";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { MAX_UPLOAD_NOTICES } from "../../powersync/upload-notices";
import { createAppPowerSyncConnector } from "../../services/powersync.connector";
import { readSyncError } from "../../powersync/sync-error";
import { JsonRequestError, ServerUnreachableError } from "../../services/http.client";
import { createTestDatabase } from "../mocks/powersync-database";

const requestJson = vi.hoisted(() => vi.fn());

vi.mock("../../services/http.client", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    requestJson,
}));

vi.mock("quasar", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    Notify: { create: vi.fn() },
}));

type TestDatabase = ReturnType<typeof createTestDatabase>;

const applied = { status: "applied" };
const rejected = (...messages: string[]) => ({
    status: "rejected",
    errors: { field: messages },
});

const warned = (...warnings: string[]) => ({ ...applied, warnings });

const upload = ({ db }: TestDatabase) =>
    createAppPowerSyncConnector(async () => undefined).uploadData(db as never);

const notices = ({ all }: TestDatabase) =>
    all("SELECT * FROM upload_notices ORDER BY id");

const announcements = () =>
    vi.mocked(Notify.create).mock.calls.map(([options]) => (options as { message: string }).message);

function insertDeparture({ insert }: TestDatabase): void {
    insert("programs", { id: "program", name: "Tours", timezone: "America/Toronto" });
    insert("products", { id: "product", program_id: "program", name: "Lake tour" });
    insert("trips", {
        id: "trip",
        program_id: "program",
        product_id: "product",
        scheduled_departure_at: "2026-07-01T14:00:00Z",
    });
    insert("bookings", {
        id: "booking",
        program_id: "program",
        trip_id: "trip",
        contact_name: "Julie Roy",
        contact_email: "julie@example.com",
        contact_phone: "555-0100",
    });
    insert("voyages", {
        id: "voyage",
        program_id: "program",
        trip_id: "trip",
        scheduled_departure_at: "2026-07-01T14:15:00Z",
    });
}

beforeEach(() => {
    requestJson.mockReset();
    vi.mocked(Notify.create).mockClear();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("refused writes", () => {
    test("are kept with the booking, the departure and the reason, and leave the queue", async () => {
        const database = createTestDatabase([
            { op: "PATCH", type: "bookings", id: "booking", data: { contact_name: "Julie Roy" } },
            { op: "PUT", type: "passengers", id: "passenger", data: { name: "Sam", booking_id: "booking", voyage_id: "voyage" } },
            { op: "PUT", type: "booking_tickets", id: "ticket", data: { booking_id: "booking" } },
        ]);
        insertDeparture(database);
        requestJson.mockResolvedValue({
            results: [rejected("Trip is full."), rejected("Already arrived."), applied],
        });

        await upload(database);

        expect(notices(database)).toMatchObject([
            {
                entity_type: "bookings",
                op: "PATCH",
                name: "Julie Roy",
                booking_name: "",
                trip_name: "Lake tour",
                departure_at: "2026-07-01T14:00:00Z",
                timezone: "America/Toronto",
                details: "julie@example.com · 555-0100",
                reasons: '["Trip is full."]',
            },
            {
                entity_type: "passengers",
                op: "PUT",
                name: "Sam",
                booking_name: "Julie Roy",
                departure_at: "2026-07-01T14:15:00Z",
                reasons: '["Already arrived."]',
            },
        ]);
        expect(database.complete).toHaveBeenCalledOnce();
    });

    test("name a deleted row from its previous values, which are not sent", async () => {
        const database = createTestDatabase([
            { op: "DELETE", type: "passengers", id: "passenger", old: { name: "Sam", booking_id: "booking", voyage_id: "voyage" } },
        ]);
        insertDeparture(database);
        requestJson.mockResolvedValue({ results: [rejected("Already arrived.")] });

        await upload(database);

        expect(notices(database)).toMatchObject([{ op: "DELETE", name: "Sam", booking_name: "Julie Roy" }]);
        expect(JSON.parse(requestJson.mock.calls[0]![1].body)).toEqual({
            client_id: "device",
            crud: [{ op: "DELETE", type: "passengers", id: "passenger" }],
        });
    });

    test("queued by an older version for a table that the app no longer has are named too", async () => {
        const database = createTestDatabase([
            { op: "PUT", type: "check_ins", id: "check-in", data: { booking_id: "booking", voyage_id: "voyage" } },
        ]);
        insertDeparture(database);
        requestJson.mockResolvedValue({ results: [rejected("Unknown type.")] });

        await upload(database);

        expect(notices(database)).toMatchObject([
            { entity_type: "check_ins", name: "Julie Roy", departure_at: "2026-07-01T14:15:00Z" },
        ]);
        expect(database.complete).toHaveBeenCalledOnce();
    });

    test("to the same row share one notice", async () => {
        const database = createTestDatabase([
            { op: "PUT", type: "guides", id: "guide", data: { name: "Alex" } },
            { op: "PATCH", type: "guides", id: "guide", data: { name: "Alexe" } },
        ]);
        requestJson.mockResolvedValue({
            results: [rejected("No program."), rejected("Not found.", "No program.")],
        });

        await upload(database);

        expect(notices(database)).toMatchObject([
            { op: "PUT", name: "Alexe", reasons: '["No program.","Not found."]' },
        ]);
    });

    test("push out the oldest notices past the limit", async () => {
        const database = createTestDatabase([{ op: "PATCH", type: "guides", id: "new" }]);
        for (let index = 0; index < MAX_UPLOAD_NOTICES; index++) {
            database.insert("upload_notices", {
                id: `old-${index}`,
                recorded_at: new Date(index).toISOString(),
            });
        }
        requestJson.mockResolvedValue({ results: [rejected("Not found.")] });

        await upload(database);

        const ids = notices(database).map(({ id }) => id);
        expect(ids).toHaveLength(MAX_UPLOAD_NOTICES);
        expect(ids).toContain("rejected:guides:new");
        expect(ids).not.toContain("old-0");
    });
});

describe("an undone or corrected departure or arrival", () => {
    const sentData = async (data: Record<string, unknown>, old?: Record<string, unknown>) => {
        requestJson.mockResolvedValue({ results: [applied] });
        await upload(createTestDatabase([{ op: "PATCH", type: "voyages", id: "voyage", data, old }]));

        return JSON.parse(requestJson.mock.calls[0]![1].body).crud[0].data;
    };

    test.each([
        ["started_at", "ready", "2026-07-01T14:00:00.789Z", "2026-07-01T14:00:00.789Z"],
        ["arrived_at", "underway", "2026-07-01 14:00:00Z", "2026-07-01T14:00:00.000Z"],
    ])("is sent with the %s that the device undid", async (column, status, previous, sent) => {
        const data = { status, [column]: null };

        expect(await sentData(data, { [column]: previous, trip_id: "trip" })).toEqual({
            ...data,
            [`undone_${column}`]: sent,
        });
    });

    test("is sent as it was queued when the device did not keep the time", async () => {
        const data = { status: "ready", started_at: null };

        expect(await sentData(data, { trip_id: "trip" })).toEqual(data);
    });

    test.each([
        ["started_at", "2026-07-01T14:00:00.789Z", "2026-07-01T14:00:00.789Z"],
        ["arrived_at", "2026-07-01 14:00:00Z", "2026-07-01T14:00:00.000Z"],
        ["started_at", null, null],
    ])("is sent with the %s that the device replaced: %s", async (column, previous, sent) => {
        const data = { [column]: "2026-07-01T14:05:00.000Z" };

        expect(await sentData(data, { started_at: null, arrived_at: null, [column]: previous })).toEqual({
            ...data,
            [`replaced_${column}`]: sent,
        });
    });

    test("is sent as it was queued when the device did not keep the replaced time", async () => {
        const data = { started_at: "2026-07-01T14:05:00.000Z" };

        expect(await sentData(data)).toEqual(data);
        requestJson.mockClear();
        expect(await sentData(data, { trip_id: "trip" })).toEqual(data);
    });

    test("is neither a first departure nor another change", async () => {
        const old = { started_at: null, arrived_at: "2026-07-01T15:00:00.000Z" };
        const departure = { status: "underway", started_at: "2026-07-01T14:05:00.000Z" };

        expect(await sentData(departure, old)).toEqual(departure);
        requestJson.mockClear();
        expect(await sentData({ trip_id: "trip" }, old)).toEqual({ trip_id: "trip" });
    });
});

describe("a batch sent again after an answer that was lost", () => {
    test("names the device and gives each write its number, both the same as before", async () => {
        const database = createTestDatabase([
            { op_id: 7, tx_id: 3, op: "PATCH", type: "guides", id: "a" },
            { op_id: 8, tx_id: 3, op: "PATCH", type: "guides", id: "b" },
        ]);
        requestJson.mockRejectedValueOnce(new ServerUnreachableError("/api/powersync/upload"));
        requestJson.mockResolvedValueOnce({ results: [applied, applied] });

        await expect(upload(database)).rejects.toThrow();
        await upload(database);

        const [lost, sentAgain] = requestJson.mock.calls.map(([, { body }]) => JSON.parse(body));
        expect(lost).toMatchObject({ client_id: "device", crud: [{ op_id: 7, tx_id: 3 }, { op_id: 8, tx_id: 3 }] });
        expect(sentAgain).toEqual(lost);
    });
});

describe("what a write says beside its columns", () => {
    test("is sent among its data", async () => {
        requestJson.mockResolvedValue({ results: [applied] });
        const cancellation = { op: "PATCH", type: "bookings", id: "booking", data: { cancelled_by: "staff" } } as const;

        await upload(createTestDatabase([{ ...cancellation, metadata: '{"is_email_announced":true}' }]));

        expect(JSON.parse(requestJson.mock.calls[0]![1].body).crud).toEqual([
            { ...cancellation, data: { cancelled_by: "staff", is_email_announced: true } },
        ]);
    });

    test("is all the data of a deletion", async () => {
        requestJson.mockResolvedValue({ results: [applied] });
        const deletion = { op: "DELETE", type: "voyages", id: "voyage" } as const;

        await upload(createTestDatabase([{ ...deletion, metadata: '{"seen_passenger_ids":["passenger"]}' }]));

        expect(JSON.parse(requestJson.mock.calls[0]![1].body).crud).toEqual([
            { ...deletion, data: { seen_passenger_ids: ["passenger"] } },
        ]);
    });
});

describe("writes accepted with a warning", () => {
    test("leave one notice, even when the batch is sent again", async () => {
        const passenger = { op: "PUT", type: "passengers", id: "passenger", data: { name: "Sam", booking_id: "booking", voyage_id: "voyage" } } as const;
        const database = createTestDatabase([passenger]);
        insertDeparture(database);
        requestJson.mockResolvedValue({
            results: [{ ...applied, warnings: ["This booking had been cancelled."] }],
        });
        database.complete.mockRejectedValueOnce(new Error("Closed."));

        await expect(upload(database)).rejects.toThrow("Closed.");
        await upload(database);

        expect(notices(database)).toMatchObject([
            {
                id: "warning:passengers:passenger",
                outcome: "warning",
                name: "Sam",
                booking_name: "Julie Roy",
                reasons: '["This booking had been cancelled."]',
            },
        ]);
    });

    test("leave a notice of their own when the server kept what the device deleted", async () => {
        const queue = [{ op: "PUT", type: "voyages", id: "voyage", data: { status: "cancelled" } }] as Parameters<typeof createTestDatabase>[0] & object;
        const database = createTestDatabase(queue);
        requestJson.mockResolvedValueOnce({ results: [warned("Check where they are.")] });
        await upload(database);

        queue.push({ op: "DELETE", type: "voyages", id: "voyage" });
        requestJson.mockResolvedValueOnce({ results: [warned("It is not deleted.")] });
        await upload(database);

        expect(notices(database)).toMatchObject([
            { outcome: "kept", op: "DELETE", reasons: '["It is not deleted."]' },
            { outcome: "warning", op: "PUT", reasons: '["Check where they are."]' },
        ]);
        expect(announcements()).toEqual(["1 change was saved with a warning", "1 item was not deleted"]);
    });
});

describe("the message after an upload", () => {
    const guide = (id: string) => ({ op: "PATCH", type: "guides", id }) as const;

    test("counts the notices of the list rather than the writes", async () => {
        const database = createTestDatabase([guide("a"), guide("a"), guide("b"), guide("c"), guide("c"), guide("d")]);
        requestJson.mockResolvedValue({
            results: [rejected("One."), rejected("Two."), rejected("One."), warned("One."), warned("Two."), applied],
        });

        await upload(database);

        expect(notices(database)).toHaveLength(3);
        expect(announcements()).toEqual(["2 changes were refused", "1 change was saved with a warning"]);
    });

    test("counts a row with a refusal and a warning once in each", async () => {
        const database = createTestDatabase([guide("a"), guide("a")]);
        requestJson.mockResolvedValue({ results: [warned("One."), rejected("Two.")] });

        await upload(database);

        expect(announcements()).toEqual(["1 change was refused", "1 change was saved with a warning"]);
    });

    test("counts a notice that an earlier upload had left", async () => {
        const database = createTestDatabase([guide("a")]);
        database.insert("upload_notices", {
            id: "rejected:guides:a",
            outcome: "rejected",
            reasons: '["One."]',
            recorded_at: "2026-07-01T14:00:00Z",
        });
        requestJson.mockResolvedValue({ results: [rejected("Two.")] });

        await upload(database);

        expect(announcements()).toEqual(["1 change was refused"]);
    });

    test("counts a notice that the list keeps past the limit, even when the clock went back", async () => {
        const database = createTestDatabase([guide("a")]);
        for (let index = 0; index < MAX_UPLOAD_NOTICES; index++) {
            // The clock of the device was ahead when it kept these.
            database.insert("upload_notices", { id: `old-${index}`, recorded_at: "2999-01-01T00:00:00Z" });
        }
        requestJson.mockResolvedValue({ results: [rejected("One.")] });

        await upload(database);

        expect(announcements()).toEqual(["1 change was refused"]);
        const ids = notices(database).map(({ id }) => id);
        expect(ids).toHaveLength(MAX_UPLOAD_NOTICES);
        expect(ids).toContain("rejected:guides:a");
    });
});

test("a new row carries its id in its data too, as it always did, and a change does not", async () => {
    const database = createTestDatabase([
        { op: "PUT", type: "guides", id: "guide", data: { name: "Alex" } },
        { op: "PATCH", type: "guides", id: "guide", data: { name: "Alexe" } },
    ]);
    requestJson.mockResolvedValue({ results: [applied, applied] });

    await upload(database);

    const { crud } = JSON.parse(requestJson.mock.calls[0]![1].body) as { crud: { data: unknown }[] };
    expect(crud.map(({ data }) => data)).toEqual([{ id: "guide", name: "Alex" }, { name: "Alexe" }]);
});

describe("failed uploads", () => {
    const write = { op: "PATCH", type: "guides", id: "guide" } as const;
    const block = ({ all }: TestDatabase) => all("SELECT * FROM upload_blocks");

    test("keep the queue and remember since when the server fails", async () => {
        const database = createTestDatabase([write]);
        database.insert("upload_blocks", { id: "current", since: "2026-07-01T14:00:00Z" });
        requestJson.mockRejectedValue(new JsonRequestError("Server Error", 500));

        await expect(upload(database)).rejects.toThrow("Server Error");

        expect(database.complete).not.toHaveBeenCalled();
        expect(block(database)).toMatchObject([{ since: "2026-07-01T14:00:00Z", server_answered: 1 }]);
    });

    test("are forgotten once the server accepts the queue", async () => {
        const database = createTestDatabase([write]);
        requestJson.mockRejectedValueOnce(new JsonRequestError("Server Error", 500));
        await expect(upload(database)).rejects.toThrow();
        expect(block(database)).toHaveLength(1);

        requestJson.mockResolvedValue({ results: [applied] });
        await upload(database);

        expect(block(database)).toEqual([]);
    });

    test.each([
        ["the device is offline", new TypeError("Failed to fetch")],
        ["the session expired", new JsonRequestError("Unauthenticated.", 401)],
        ["the token of the session expired", new JsonRequestError("CSRF token mismatch.", 419)],
        ["only the proxy of the server answers", new JsonRequestError("Service Unavailable", 503)],
    ])("do not count as a blocked queue when %s", async (_reason, error) => {
        const database = createTestDatabase([write]);
        requestJson.mockRejectedValue(error);

        await expect(upload(database)).rejects.toThrow(error.message);

        expect(block(database)).toEqual([]);
    });

    test.each([0, 1])("leave a block as it is when only the proxy of the server answers (server_answered: %i)", async (answered) => {
        const database = createTestDatabase([write]);
        database.insert("upload_blocks", { id: "current", since: "2026-07-01T14:00:00Z", server_answered: answered });
        requestJson.mockRejectedValue(new JsonRequestError("Bad Gateway", 502));

        await expect(upload(database)).rejects.toThrow();

        expect(block(database)).toMatchObject([{ since: "2026-07-01T14:00:00Z", server_answered: answered }]);
    });

    test("mark a blocked queue as offline when the network is lost", async () => {
        const database = createTestDatabase([write]);
        database.insert("upload_blocks", { id: "current", since: "2026-07-01T14:00:00Z" });
        requestJson.mockRejectedValue(new TypeError("Failed to fetch"));

        await expect(upload(database)).rejects.toThrow();

        expect(block(database)).toMatchObject([{ since: "2026-07-01T14:00:00Z", server_answered: 0 }]);
    });

    test("keep the queue when a 200 response has no result per entry", async () => {
        const database = createTestDatabase([write]);
        requestJson.mockResolvedValue({});

        await expect(upload(database)).rejects.toThrow(
            "Upload response does not match the entries sent.",
        );

        expect(database.complete).not.toHaveBeenCalled();
    });
});

test.each([
    ["the server answers, in French", new JsonRequestError("Votre session a expiré. Reconnectez-vous.", 401), "session"],
    ["the server fails", new JsonRequestError("Server Error", 500), "other"],
    ["nothing answers", new ServerUnreachableError("/api"), "network"],
])("PowerSync is told why our server did not do its part, when %s", async (_case, error, cause) => {
    requestJson.mockRejectedValue(error);
    const connector = createAppPowerSyncConnector(async () => undefined);
    const { db } = createTestDatabase([{ op: "PUT", type: "boats", id: "boat", data: { name: "Alizé" } }]);

    for (const attempt of [connector.fetchCredentials(), connector.uploadData(db)]) {
        const reason: unknown = await attempt.catch((rejection: unknown) => rejection);

        expect(readSyncError(reason)).toMatchObject({ cause, isFromAppServer: true, message: error.message });
    }
});
