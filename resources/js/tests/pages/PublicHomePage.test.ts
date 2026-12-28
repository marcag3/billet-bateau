import { describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { createMemoryHistory, createRouter } from 'vue-router';
import PublicHomePage from '../../pages/PublicHomePage.vue';
import { quasarOptions } from '../../quasar.options';

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock('../../services/publicApi', () => ({
    fetchPublicJson: () =>
        Promise.resolve({ data: [{ id: 'program-1', name: 'Harbor Tours', path_segment: 'harbor-tours' }] }),
}));

describe('PublicHomePage', () => {
    it('gives each program card a single link, named after the program', async () => {
        const router = createRouter({
            history: createMemoryHistory(),
            routes: [{ path: '/programs/:identifier', name: 'public.program', component: { template: '<div />' } }],
        });
        const wrapper = mount(PublicHomePage, {
            global: {
                plugins: [[Quasar, quasarOptions], router],
                stubs: { QPage: { template: '<main class="q-page"><slot /></main>' } },
            },
        });
        await flushPromises();

        const focusable = wrapper.findAll('a, button, [tabindex]');
        expect(focusable).toHaveLength(1);
        expect(focusable[0].element.tagName).toBe('A');
        expect(focusable[0].attributes('href')).toBe('/programs/harbor-tours');
        expect(focusable[0].attributes('aria-label')).toBe('publicHome.viewProgram: Harbor Tours');
    });
});
