import { ulid } from "ulid";
import { getAppPowerSyncContext } from "../../powersync/app-powersync.runtime";
import { writeLocally } from "../../powersync/local-writes";
import { translate } from "../../utilities/i18n";

const powersync = getAppPowerSyncContext();

export interface CreateTemplateDayParams {
    name: string;
}

/**
 * Insert a new template day row into the local PowerSync collection.
 * The name defaults to "Untitled" if blank (matching the backend model).
 */
export async function createTemplateDayRow(
    params: CreateTemplateDayParams,
): Promise<string> {
    const pid = powersync.activeProgramIdRef.value.trim();
    if (pid.length === 0) {
        throw new Error(translate("common.selectProgramFirst"));
    }
    const id = ulid();
    await writeLocally("template_days", (templateDays) =>
        templateDays.insert({
            id,
            program_id: pid,
            name: params.name.trim().length > 0 ? params.name.trim() : "Untitled",
        }),
    );
    return id;
}
