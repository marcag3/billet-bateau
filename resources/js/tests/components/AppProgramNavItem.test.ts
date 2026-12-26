import { mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { describe, expect, it } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import AppProgramNavItem from '../../components/molecules/AppProgramNavItem.vue';
import { quasarOptions } from '../../quasar.options';

describe('AppProgramNavItem', () => {
    it('is a link in a list item, and marks the current page', async () => {
        const component = { render: () => null };
        const router = createRouter({
            history: createMemoryHistory(),
            routes: ['boats', 'guides'].map((name) => ({ path: `/${name}`, name, component })),
        });
        await router.push('/boats');
        const [boats, guides] = ['boats', 'guides'].map((name) =>
            mount(AppProgramNavItem, {
                props: { icon: 'edit', label: name, to: { name }, exact: true },
                global: { plugins: [[Quasar, quasarOptions], router] },
            }),
        );

        expect(boats.element.tagName).toBe('LI');
        expect(boats.get('a').attributes()).toMatchObject({ href: '/boats', 'aria-current': 'page' });
        expect(guides.get('a').attributes('aria-current')).toBeUndefined();
    });
});
