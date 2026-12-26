/** The `localStorage` of the browser, which may be unavailable (private mode, blocked by a setting) or full. */
export function readDeviceValue(key: string): string | null {
    try {
        return window.localStorage.getItem(key);
    } catch {
        return null;
    }
}

/**
 * @param key
 * @param value `null` removes it
 * @returns whether the device keeps it
 */
export function writeDeviceValue(key: string, value: string | null): boolean {
    try {
        if (value === null) {
            window.localStorage.removeItem(key);
        } else {
            window.localStorage.setItem(key, value);
        }

        return true;
    } catch {
        return false;
    }
}
