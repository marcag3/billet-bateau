import { PowerSyncDatabase, WebStreamingSyncImplementation } from "@powersync/web";
import { expect, test, vi } from "vitest";
import { requestUpload } from "../../powersync/outbox";

test("the queue is sent through PowerSync, once it is connected", () => {
    const triggerCrudUpload = vi.fn();

    requestUpload({ syncStreamImplementation: null } as never);
    requestUpload({ syncStreamImplementation: { triggerCrudUpload } } as never);

    expect(triggerCrudUpload).toHaveBeenCalledOnce();
});

// Neither is in the public types: an update of PowerSync may rename them without a word.
test("PowerSync still has what sends the queue", () => {
    expect("syncStreamImplementation" in PowerSyncDatabase.prototype).toBe(true);
    expect(WebStreamingSyncImplementation.prototype.triggerCrudUpload).toBeTypeOf("function");
});
