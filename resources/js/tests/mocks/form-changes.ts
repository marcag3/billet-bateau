import type { VueWrapper } from '@vue/test-utils';
import AppForm from '../../components/ui/AppForm.vue';

/** Whether the form asks before it loses what is typed. */
export const hasChanges = (wrapper: Pick<VueWrapper, 'findComponent'>) => wrapper.findComponent(AppForm).props('hasChanges');
