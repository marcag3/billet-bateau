import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import PublicProgramBanner from '../../components/public-program/PublicProgramBanner.vue';
import { quasarOptions } from '../../quasar.options';

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({ t: (key: string) => key }),
}));

/** The test page has no layout: these heights stand for a text cut after its first lines, or not. */
async function mountBanner(textHeight: number) {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(textHeight);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(44);
    const wrapper = mount(PublicProgramBanner, {
        props: { name: 'Program One', description: 'A description', imageUrl: '/banner.jpg' },
        global: { plugins: [[Quasar, quasarOptions]] },
    });
    await flushPromises();

    return wrapper;
}

describe('PublicProgramBanner', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('opens and closes a description that is cut', async () => {
        const wrapper = await mountBanner(200);
        const toggle = wrapper.get('button');
        expect(toggle.text()).toBe('publicProgram.showMore');
        expect(toggle.attributes('aria-expanded')).toBe('false');

        await toggle.trigger('click');
        expect(toggle.text()).toBe('publicProgram.showLess');
        expect(toggle.attributes('aria-expanded')).toBe('true');

        await toggle.trigger('click');
        expect(toggle.text()).toBe('publicProgram.showMore');
    });

    it('offers nothing to open when the whole description shows', async () => {
        const wrapper = await mountBanner(44);
        expect(wrapper.find('button').exists()).toBe(false);
    });
});
