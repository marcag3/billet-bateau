import { flushPromises } from "@vue/test-utils";
import { Notify } from "quasar";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { isUploadNoticesDialogOpen, MAX_UPLOAD_NOTICES, watchUploadNotices } from "../../powersync/upload-notices";
import { createAppPowerSyncConnector, type OwnerSession } from "../../services/powersync.connector";
import { readSyncError } from "../../powersync/sync-error";
import { InterceptedAnswerError, JsonRequestError, ServerUnreachableError } from "../../services/http.client";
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

/** The session belongs to the owner of the local data, unless `require` or the server says otherwise. */
const sessionOf = (given: Partial<OwnerSession> = {}): OwnerSession => ({
    ownerId: "marie",
    require: async () => undefined,
    follow: async () => undefined,
    ...given,
});

const upload = ({ db }: TestDatabase, session = sessionOf()) =>
    createAppPowerSyncConnector(session, new AbortController().signal).uploadData(db as never);

/** Uploads while the tab follows the notices, as the app does. */
async function uploadAndAnnounce(database: TestDatabase): Promise<void> {
    const end = new AbortController();
    watchUploadNotices(database.db, end.signal);
    await flushPromises();
    await upload(database);
    await flushPromises();
    end.abort();
}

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

    test("tell their actions, for the announcement that waits for them", async () => {
        const database = createTestDatabase([
            { tx_id: 7, op: "PATCH", type: "guides", id: "guide" },
            { tx_id: 9, op: "PATCH", type: "guides", id: "guide" },
        ]);
        requestJson.mockResolvedValue({ results: [rejected("One."), rejected("Two.")] });

        await upload(database);

        expect(notices(database)).toMatchObject([{ action_ids: "[7,9]" }]);
    });

    test("of a deletion keep only the last reason, apart from those of the changes", async () => {
        const queue = [
            { op: "PATCH", type: "programs", id: "program", data: { name: "Tours" } },
            { op: "DELETE", type: "programs", id: "program" },
        ] as Parameters<typeof createTestDatabase>[0] & object;
        const database = createTestDatabase(queue);
        requestJson.mockResolvedValueOnce({ results: [rejected("Too long."), rejected("Guests are on board.")] });
        await upload(database);

        queue.push({ op: "DELETE", type: "programs", id: "program" });
        requestJson.mockResolvedValueOnce({ results: [rejected("A trip is on the water.")] });
        await upload(database);

        expect(notices(database)).toMatchObject([
            { op: "DELETE", reasons: '["A trip is on the water."]' },
            { op: "PATCH", reasons: '["Too long."]' },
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

describe("an action of several writes", () => {
    const sale = [
        { tx_id: 1, op: "PUT", type: "bookings", id: "sale", data: { contact_name: "Marie Tremblay", contact_phone: "555-0101", trip_id: "trip", program_id: "program" } },
        ...["a", "b", "c", "d"].map((id) => ({ tx_id: 1, op: "PUT", type: "booking_tickets", id, data: { name: "Marie Tremblay", booking_id: "sale" } }) as const),
        ...["e", "f"].map((id) => ({ tx_id: 1, op: "PUT", type: "passengers", id, data: { name: "Marie Tremblay", booking_id: "sale", voyage_id: "voyage" } }) as const),
    ] as const;

    test("that is refused leaves one notice, with the name of the guest and what they bought", async () => {
        const database = createTestDatabase([...sale]);
        insertDeparture(database);
        const refused = rejected("Trip is full.", "The 2 guests stay on the manifest.");
        requestJson.mockResolvedValue({ results: [...Array(5).fill(refused), applied, applied] });

        await uploadAndAnnounce(database);

        expect(notices(database)).toMatchObject([
            {
                entity_type: "bookings",
                op: "PUT",
                name: "Marie Tremblay",
                trip_name: "Lake tour",
                details: "555-0101 · 4 tickets",
                reasons: '["Trip is full.","The 2 guests stay on the manifest."]',
            },
        ]);
        expect(announcements()).toEqual(["1 change was refused"]);
    });

    test.each([
        ["a boarding", [
            { op: "PUT", type: "voyages", id: "new" },
            { op: "PUT", type: "passengers", id: "passenger", data: { name: "Sam", booking_id: "booking" } },
        ], { entity_type: "passengers", name: "Sam", booking_name: "Julie Roy" }],
        ["a departure", [
            { op: "PUT", type: "voyage_boat", id: "crew", data: { voyage_id: "voyage" } },
            { op: "PATCH", type: "voyages", id: "voyage", data: { status: "underway" } },
        ], { entity_type: "voyages", op: "PATCH", trip_name: "Lake tour" }],
    ] as const)("that is %s is named after what staff know", async (_what, writes, notice) => {
        const database = createTestDatabase(writes.map((write) => ({ ...write, tx_id: 1 })));
        insertDeparture(database);
        requestJson.mockResolvedValue({ results: writes.map(() => rejected("Not found.")) });

        await uploadAndAnnounce(database);

        expect(notices(database)).toMatchObject([notice]);
    });

    test("is never cut in two uploads", async () => {
        const writes = (txId: number, count: number) =>
            Array.from({ length: count }, (_, index) => ({ tx_id: txId, op: "PATCH", type: "guides", id: `${txId}-${index}` }) as const);
        const database = createTestDatabase([...writes(1, 60), ...writes(2, 30), ...writes(3, 60), ...writes(4, 150), ...writes(5, 1)]);
        requestJson.mockImplementation(async (_url: string, { body }: { body: string }) => ({
            results: JSON.parse(body).crud.map(() => applied),
        }));

        await upload(database);

        const sent = requestJson.mock.calls.map(([, { body }]) => JSON.parse(body).crud.map(({ tx_id }: { tx_id: number }) => tx_id));
        expect(sent.map((ids) => [ids.length, ...new Set(ids)])).toEqual([[90, 1, 2], [60, 3], [150, 4], [1, 5]]);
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

test("a long queue stops between two batches when someone else signs in", async () => {
    const queue = Array.from({ length: 101 }, (_, index) => ({
        op: "PATCH" as const,
        type: "bookings",
        id: `booking-${index}`,
        data: { contact_name: "Julie Roy" },
    }));
    const { db, complete } = createTestDatabase(queue);
    let isSessionOfOwner = true;
    requestJson.mockImplementation(async (_url: string, { body }: { body: string }) => {
        isSessionOfOwner = false;

        return { results: (JSON.parse(body) as { crud: unknown[] }).crud.map(() => applied) };
    });
    const session = sessionOf({
        require: async () => {
            if (!isSessionOfOwner) {
                throw new Error("Someone else signed in.");
            }
        },
    });
    const connector = createAppPowerSyncConnector(session, new AbortController().signal);

    await expect(connector.uploadData(db)).rejects.toThrow("Someone else signed in.");

    expect(requestJson).toHaveBeenCalledOnce();
    expect(complete).toHaveBeenCalledExactlyOnceWith(100);
});

describe("the local data of someone, under the session of someone else", () => {
    const write = { op: "PATCH", type: "guides", id: "guide" } as const;
    const refusal = new JsonRequestError("This data belongs to someone else.", 409);

    test("each request says whose data it is, and not in the address", async () => {
        requestJson.mockResolvedValueOnce({ results: [applied] }).mockResolvedValueOnce({ endpoint: "https://sync.test", token: "token" });

        await upload(createTestDatabase([write]));
        await createAppPowerSyncConnector(sessionOf(), new AbortController().signal).fetchCredentials();

        const calls = requestJson.mock.calls as [string, { headers: Record<string, string> }][];
        expect(calls).toHaveLength(2);
        for (const [url, { headers }] of calls) {
            expect(headers).toMatchObject({ "X-Local-Data-Owner": "marie" });
            expect(url).not.toContain("marie");
        }
    });

    test.each([
        ["the server names the next person", async () => undefined],
        ["the server does not say who it is", async () => Promise.reject(new TypeError("Failed to fetch"))],
    ])("keeps its queue, which is not blocked, and follows the session: %s", async (_name, answer) => {
        const follow = vi.fn(answer);
        const database = createTestDatabase([write]);
        requestJson.mockRejectedValue(refusal);

        const reason: unknown = await upload(database, sessionOf({ follow })).catch((error: unknown) => error);

        expect(readSyncError(reason)).toMatchObject({ cause: "session", isFromAppServer: true });
        expect(follow).toHaveBeenCalledOnce();
        expect(requestJson).toHaveBeenCalledOnce();
        expect(database.complete).not.toHaveBeenCalled();
        expect(database.all("SELECT * FROM upload_blocks")).toMatchObject([{ since: null, server_answered: 0 }]);
        expect(notices(database)).toEqual([]);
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

describe("a tab that sleeps while it sends, and another one that sends the same queue", () => {
    const queue = () => [
        { op: "PATCH", type: "guides", id: "accepted" } as const,
        { op: "PATCH", type: "guides", id: "refused" } as const,
    ];
    const answer = { results: [applied, rejected("Not found.")] };
    const numbers = ({ all }: TestDatabase) => all("SELECT id FROM ps_crud").map(({ id }) => id);

    /** Sends from a tab whose answer waits until it wakes up, once the other tab has sent it all. */
    async function sleepWhileSending(database: TestDatabase, whileAsleep: () => Promise<void>, outcome: unknown = answer) {
        let wake: () => void = () => undefined;
        let hasLostTurn = false;
        requestJson.mockImplementationOnce(async () => {
            await new Promise<void>((resolve) => (wake = resolve));
            if (outcome instanceof Error) {
                throw outcome;
            }

            return outcome;
        });
        const sending = createAppPowerSyncConnector(sessionOf(), new AbortController().signal, async () => hasLostTurn)
            .uploadData(database.db);
        await vi.waitFor(() => expect(requestJson).toHaveBeenCalledOnce());
        hasLostTurn = true;
        await whileAsleep();
        wake();
        await sending;
        await flushPromises();
    }

    test("handle each answer once, and leave alone what was changed since", async () => {
        const database = createTestDatabase(queue());
        const end = new AbortController();
        watchUploadNotices(database.db, end.signal);
        await flushPromises();

        await sleepWhileSending(database, async () => {
            requestJson.mockResolvedValueOnce(answer);
            await upload(database);
            await flushPromises();
            expect(announcements()).toEqual(["1 change was refused"]);
            // Staff read it, then made another change, which waits.
            await database.db.execute("DELETE FROM upload_notices");
            await database.db.execute("INSERT INTO ps_crud (data) VALUES (?)", [JSON.stringify(queue()[0])]);
            await database.db.execute("INSERT INTO upload_blocks (id, since) VALUES ('current', '2026-07-01T14:00:00Z')");
        });
        end.abort();

        expect(notices(database)).toEqual([]);
        expect(announcements()).toEqual(["1 change was refused"]);
        expect(numbers(database)).toEqual([3]);
        // The second end would make PowerSync wait for a checkpoint that the other tab already has.
        expect(database.complete).toHaveBeenCalledExactlyOnceWith(2);
        expect(database.all("SELECT * FROM upload_blocks")).toHaveLength(1);
        expect(requestJson).toHaveBeenCalledTimes(2);
    });

    test("keep the answers that the first one still brings, and only the others from the second", async () => {
        const database = createTestDatabase(queue());
        const end = new AbortController();
        watchUploadNotices(database.db, end.signal);
        await flushPromises();
        let wakeSecond: () => void = () => undefined;
        let second: Promise<void> = Promise.resolve();

        await sleepWhileSending(database, async () => {
            await database.db.execute("INSERT INTO ps_crud (data) VALUES (?)", [JSON.stringify({ ...queue()[1], id: "later" })]);
            requestJson.mockImplementationOnce(async () => {
                await new Promise<void>((resolve) => (wakeSecond = resolve));

                return { results: [...answer.results, rejected("Too late.")] };
            });
            second = upload(database);
            await vi.waitFor(() => expect(requestJson).toHaveBeenCalledTimes(2));
        });
        expect(numbers(database)).toEqual([3]);
        wakeSecond();
        await second;
        await flushPromises();
        end.abort();

        expect(notices(database)).toMatchObject([
            { id: "rejected:guides:later", reasons: '["Too late."]' },
            { id: "rejected:guides:refused", reasons: '["Not found."]' },
        ]);
        expect(announcements()).toEqual(["1 change was refused", "1 change was refused"]);
        expect(numbers(database)).toEqual([]);
    });

    test("say nothing of the request that failed in its sleep", async () => {
        const database = createTestDatabase(queue());

        await sleepWhileSending(database, async () => undefined, new TypeError("Failed to fetch"));

        expect(numbers(database)).toEqual([1, 2]);
        expect(database.all("SELECT * FROM upload_blocks")).toEqual([]);
    });

    test("send no other batch from the first one", async () => {
        const database = createTestDatabase(queue());

        await sleepWhileSending(database, async () => {
            await database.db.execute("INSERT INTO ps_crud (data) VALUES (?)", [JSON.stringify(queue()[0])]);
        });

        expect(numbers(database)).toEqual([3]);
        expect(requestJson).toHaveBeenCalledOnce();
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

describe("the program of a write", () => {
    test.each([
        ["alone", '{"action_program_id":"program"}', undefined],
        ["with what the write says beside its columns", '{"seen_passenger_ids":[],"action_program_id":"program"}', { seen_passenger_ids: [] }],
    ])("is sent beside its data, which it does not change: %s", async (_case, metadata, data) => {
        requestJson.mockResolvedValue({ results: [applied] });
        const deletion = { op: "DELETE", type: "voyages", id: "voyage" } as const;

        await upload(createTestDatabase([{ ...deletion, metadata }]));

        expect(JSON.parse(requestJson.mock.calls[0]![1].body).crud).toEqual([
            { ...deletion, program_id: "program", ...(data && { data }) },
        ]);
    });

    test("is missing from a write queued before the app named it", async () => {
        requestJson.mockResolvedValue({ results: [applied] });
        const boarding = { op: "PUT", type: "passengers", id: "sam", data: { id: "sam", name: "Sam" } } as const;

        await upload(createTestDatabase([{ ...boarding, metadata: '{"program_id":"program"}' }]));

        expect(JSON.parse(requestJson.mock.calls[0]![1].body).crud).toEqual([
            { ...boarding, data: { ...boarding.data, program_id: "program" } },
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
        await uploadAndAnnounce(database);

        queue.push({ op: "DELETE", type: "voyages", id: "voyage" });
        requestJson.mockResolvedValueOnce({ results: [warned("It is not deleted.")] });
        await uploadAndAnnounce(database);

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

        await uploadAndAnnounce(database);

        expect(notices(database)).toHaveLength(3);
        expect(announcements()).toEqual(["2 changes were refused", "1 change was saved with a warning"]);
    });

    test("opens the list", async () => {
        const database = createTestDatabase([guide("a")]);
        requestJson.mockResolvedValue({ results: [rejected("One.")] });
        await uploadAndAnnounce(database);

        const { actions } = vi.mocked(Notify.create).mock.calls[0]![0] as { actions: { handler: () => void }[] };
        actions[0]!.handler();

        expect(isUploadNoticesDialogOpen.value).toBe(true);
        isUploadNoticesDialogOpen.value = false;
    });

    test("leaves out the notices that were there before the app opened, and those dismissed", async () => {
        const database = createTestDatabase([guide("a")]);
        database.insert("upload_notices", { id: "rejected:guides:b", outcome: "rejected", recorded_at: "2026-07-01T14:00:00Z" });
        database.insert("upload_notices", { id: "rejected:guides:c", outcome: "rejected", recorded_at: "2026-07-01T14:00:00Z" });
        requestJson.mockResolvedValue({ results: [applied] });
        await uploadAndAnnounce(database);
        await database.db.execute("DELETE FROM upload_notices WHERE id = ?", ["rejected:guides:b"]);

        expect(announcements()).toEqual([]);
    });

    test("comes in every tab, also in the one that did not upload", async () => {
        const database = createTestDatabase([guide("a")]);
        const otherTab = new AbortController();
        watchUploadNotices(database.db, otherTab.signal);
        requestJson.mockResolvedValue({ results: [rejected("One.")] });
        await uploadAndAnnounce(database);
        otherTab.abort();

        expect(announcements()).toEqual(["1 change was refused", "1 change was refused"]);
    });

    test("counts a row with a refusal and a warning once in each", async () => {
        const database = createTestDatabase([guide("a"), guide("a")]);
        requestJson.mockResolvedValue({ results: [warned("One."), rejected("Two.")] });

        await uploadAndAnnounce(database);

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

        await uploadAndAnnounce(database);

        expect(announcements()).toEqual(["1 change was refused"]);
    });

    test("counts a notice that the list keeps past the limit, even when the clock went back", async () => {
        const database = createTestDatabase([guide("a")]);
        for (let index = 0; index < MAX_UPLOAD_NOTICES; index++) {
            // The clock of the device was ahead when it kept these.
            database.insert("upload_notices", { id: `old-${index}`, recorded_at: "2999-01-01T00:00:00Z" });
        }
        requestJson.mockResolvedValue({ results: [rejected("One.")] });

        await uploadAndAnnounce(database);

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
        ["the page of a Wi-Fi answers", new InterceptedAnswerError("/api/powersync/upload")],
    ])("do not count as a blocked queue when %s", async (_reason, error) => {
        const database = createTestDatabase([write]);
        requestJson.mockRejectedValue(error);

        await expect(upload(database)).rejects.toThrow(error.message);

        expect(block(database)).toMatchObject([{ since: null, server_answered: 0 }]);
    });

    test.each([
        ["the proxy of the server", 0, new JsonRequestError("Bad Gateway", 502)],
        ["the proxy of the server", 1, new JsonRequestError("Bad Gateway", 502)],
        ["the page of a Wi-Fi", 0, new InterceptedAnswerError("/api/powersync/upload")],
        ["the page of a Wi-Fi", 1, new InterceptedAnswerError("/api/powersync/upload")],
    ])("leave a block as it is when only %s answers (server_answered: %i)", async (_name, answered, error) => {
        const database = createTestDatabase([write]);
        database.insert("upload_blocks", { id: "current", since: "2026-07-01T14:00:00Z", server_answered: answered });
        requestJson.mockRejectedValue(error);

        await expect(upload(database)).rejects.toThrow();

        expect(database.complete).not.toHaveBeenCalled();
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
    const connector = createAppPowerSyncConnector(sessionOf(), new AbortController().signal);
    const { db } = createTestDatabase([{ op: "PUT", type: "boats", id: "boat", data: { name: "Alizé" } }]);

    for (const attempt of [connector.fetchCredentials(), connector.uploadData(db)]) {
        const reason: unknown = await attempt.catch((rejection: unknown) => rejection);

        expect(readSyncError(reason)).toMatchObject({ cause, isFromAppServer: true, message: error.message });
    }
});

describe("closing the local data", () => {
    const forever = () => new Promise<never>(() => undefined);
    const never = vi.fn(forever);

    test.each([
        ["uploadData", "the check of the session", never, undefined],
        ["uploadData", "the server", async () => undefined, never],
        ["fetchCredentials", "the check of the session", never, undefined],
        ["fetchCredentials", "the server", async () => undefined, never],
    ] as const)("ends %s at once while it waits for %s, which others may wait for too", async (exchange, _what, requireSession, answer) => {
        never.mockClear();
        requestJson.mockImplementation(answer ?? (async () => ({})));
        const closing = new AbortController();
        const { db } = createTestDatabase([{ op: "PATCH", type: "guides", id: "guide" }]);
        const outcome = vi.fn();

        const exchanging = createAppPowerSyncConnector(sessionOf({ require: requireSession }), closing.signal)[exchange](db);
        exchanging.then(outcome, outcome);
        await vi.waitFor(() => expect(never).toHaveBeenCalledOnce());
        closing.abort();

        await vi.waitFor(() => expect(outcome).toHaveBeenCalledOnce());
        await expect(exchanging).rejects.toThrow();
    });

    test("leaves the block of the queue as it is: the network did nothing", async () => {
        const database = createTestDatabase([{ op: "PATCH", type: "guides", id: "guide" }]);
        database.insert("upload_blocks", { id: "current", since: "2026-07-01T14:00:00Z", server_answered: 1 });
        const closing = new AbortController();
        requestJson.mockImplementation(async (url: string) => {
            closing.abort();
            throw new ServerUnreachableError(url);
        });

        await expect(createAppPowerSyncConnector(sessionOf(), closing.signal).uploadData(database.db)).rejects.toThrow();

        expect(database.all("SELECT * FROM upload_blocks")).toMatchObject([{ server_answered: 1 }]);
    });
});
