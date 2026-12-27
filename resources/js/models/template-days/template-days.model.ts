import { ulid } from "ulid";
import { getAppPowerSyncContext } from "../../powersync/app-powersync.runtime";
import { writeLocally } from "../../powersync/local-writes";
import { translate } from "../../utilities/i18n";
import { UserFacingError } from "../../utilities/user-facing-error";

const powersync = getAppPowerSyncContext();

export interface CreateTemplateDayParams {
    name: string;
}

/**
 * Insert a new template day row into the local PowerSync collection.
 */
export async function createTemplateDayRow(
    params: CreateTemplateDayParams,
): Promise<string> {
    const pid = powersync.activeProgramIdRef.value.trim();
    if (pid.length === 0) {
        throw new UserFacingError(translate("common.selectProgramFirst"));
    }
    const id = ulid();
    await writeLocally("template_days", (templateDays) =>
        templateDays.insert({
            id,
            program_id: pid,
            name: params.name,
        }),
    );
    return id;
}
