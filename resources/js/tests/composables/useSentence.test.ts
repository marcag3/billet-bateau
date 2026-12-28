import * as Sentry from '@sentry/vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSentence } from '../../composables/useSentence';
import { describeError } from '../../utilities/describe-error';
import { setLocale, translate } from '../../utilities/i18n';
import en from '../../utilities/locales/en';
import fr from '../../utilities/locales/fr';

vi.mock('@sentry/vue', () => ({ captureException: vi.fn() }));

beforeEach(() => setLocale('fr'));
afterEach(() => setLocale('en'));

describe('useSentence', () => {
    it('says the same in the language of the app, until it is cleared', () => {
        const message = useSentence();
        expect(message.value).toBe('');

        message.value = () => translate('publicHome.loadError');
        expect(message.value).toBe(fr.publicHome.loadError);
        setLocale('en');
        expect(message.value).toBe(en.publicHome.loadError);

        message.value = '';
        expect(message.value).toBe('');
    });

    it('reports an error even when the page that would show it is gone', () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const error = new Error('No canvas.');

        useSentence().value = () => describeError(error, translate('publicHome.loadError'));

        expect(vi.mocked(Sentry.captureException).mock.calls).toEqual([[error]]);
    });
});
