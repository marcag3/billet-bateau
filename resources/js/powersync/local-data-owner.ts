import {
    readDeviceValue,
    writeDeviceValue,
} from "../utilities/device-storage";

const LOCAL_DATA_OWNER_STORAGE_KEY = "billbateau.powersync.owner";

/** The user whose rows and unsent writes the local database holds. */
export function readLocalDataOwner(): string | null {
    return readDeviceValue(LOCAL_DATA_OWNER_STORAGE_KEY);
}

/** Does nothing without a storage (private mode): the logout wipe still applies. */
export function writeLocalDataOwner(userId: string | null): void {
    writeDeviceValue(LOCAL_DATA_OWNER_STORAGE_KEY, userId);
}
