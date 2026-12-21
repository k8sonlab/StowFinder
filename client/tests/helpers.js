import { defineComponent, h } from 'vue';
import { mount } from '@vue/test-utils';
import NotificationHost from '../src/components/NotificationHost.vue';

// Mounts a view next to the notification host, as App.vue does, so toasts and confirmation dialogs are real
export function mountWithHost(component, props = {}, plugins = []) {
  const Wrapper = defineComponent({
    render: () => h('div', [h(component, props), h(NotificationHost)])
  });
  return mount(Wrapper, { attachTo: document.body, global: { plugins } });
}

export const confirmDialog = (wrapper) => wrapper.find('.confirm-box');
export const confirmButton = (wrapper) => wrapper.get('.confirm-box .confirm-danger, .confirm-box .confirm-primary');
export const cancelButton = (wrapper) => wrapper.get('.confirm-box .confirm-cancel');
export const toastTexts = (wrapper) => wrapper.findAll('.toast').map((toast) => toast.find('.toast-message').text());

// A text field and an item of a category that has it, for the views that show items
export const NAME_FIELD = { id: 'field-name', category_id: 'c1', key: 'name', label: 'Name', type: 'text', is_important: true, sort_order: 0, options: [] };
export const entry = (id, name, extra = {}) => ({
  id, category_id: 'c1', category_name: 'Screws', display_name: name, quantity: 1, notes: '',
  container_id: null, storage_id: null, box_name: null, values: { name }, ...extra
});
