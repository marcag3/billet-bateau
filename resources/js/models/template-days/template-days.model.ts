import { ulid } from "ulid";
import { getAppPowerSyncContext } from "../../powersync/app-powersync.runtime";
import { writeTogether, type SavedChange } from "../../powersync/local-writes";
import { translate } from "../../utilities/i18n";
import { UserFacingError } from "../../utilities/user-facing-error";

const powersync = getAppPowerSyncContext();

export interface CreateTemplateDayParams {
    name: string;
}

/**
 * Insert a new template day row into the local PowerSync collection, and return its id.
 */
export async function createTemplateDayRow(
    params: CreateTemplateDayParams,
): Promise<SavedChange<string>> {
    const pid = powersync.activeProgramIdRef.value.trim();
    if (pid.length === 0) {
        throw new UserFacingError(translate("common.selectProgramFirst"));
    }
    const id = ulid();
    return writeTogether((write) => {
        write("template_days", (templateDays) =>
            templateDays.insert({
                id,
                program_id: pid,
                name: params.name,
            }),
        );

        return id;
    });
}
