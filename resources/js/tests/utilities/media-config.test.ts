import { afterEach, describe, expect, it } from 'vitest';
import {
    APP_MEDIA_CONFIG_META_NAME,
    getAppMediaConfig,
    mediaPublicBaseUrl,
    readAppMediaConfigFromMeta,
    resetAppMediaConfig,
} from '../../utilities/media-config';

function setMetaConfig(payload: Record<string, unknown>): void {
    const element = document.createElement('meta');
    element.setAttribute('name', APP_MEDIA_CONFIG_META_NAME);
    element.setAttribute('content', JSON.stringify(payload));
    document.head.appendChild(element);
}

describe('media-config', () => {
    afterEach(() => {
        document.querySelectorAll(`meta[name="${APP_MEDIA_CONFIG_META_NAME}"]`).forEach((node) => {
            node.remove();
        });
        resetAppMediaConfig();
    });

    it('reads public base url from meta', () => {
        setMetaConfig({
            publicBaseUrl: 'https://cdn.example/app',
        });

        expect(readAppMediaConfigFromMeta()).toEqual({
            publicBaseUrl: 'https://cdn.example/app',
        });
        expect(mediaPublicBaseUrl()).toBe('https://cdn.example/app');
        expect(getAppMediaConfig()).not.toBeNull();
    });
});
