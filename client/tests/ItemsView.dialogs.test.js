import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import ItemsView from '../src/views/ItemsView.vue';
import { entriesService, categoriesService, locationsService } from '../src/services/api.js';
import { resetNotifications } from '../src/composables/useNotifications.js';
import { NAME_FIELD, cancelButton, confirmButton, confirmDialog, entry, mountWithHost, toastTexts } from './helpers.js';

vi.mock('../src/services/api.js', () => ({
  entriesService: { getAll: vi.fn(), update: vi.fn(), create: vi.fn(), delete: vi.fn(), updateQuantity: vi.fn() },
  categoriesService: { getAll: vi.fn(), getFields: vi.fn().mockResolvedValue({ data: [] }) },
  locationsService: { getBoxes: vi.fn() },
  enumsService: { getValues: vi.fn() }
}));

enableAutoUnmount(afterEach);

const screw = entry('screw-1', 'M3 x 10', { category_id: 'c-screw', quantity: 5, container_id: 'box-1' });
const other = entry('other-1', 'USB cable', { category_id: 'c-other', category_name: 'Other Items', quantity: 2, container_id: 'box-1' });

async function mountCategory(category, rows) {
  entriesService.getAll.mockResolvedValue({ data: rows });
  const wrapper = mountWithHost(ItemsView, { selectedCategory: category });
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetNotifications();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(window, 'alert').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockImplementation(() => true);
  categoriesService.getAll.mockResolvedValue({ data: [{ id: 'c-screw', name: 'Screws' }, { id: 'c-other', name: 'Other Items' }] });
  locationsService.getBoxes.mockResolvedValue({ data: [{ id: 'box-1', storage_id: 'S1-B01', box_name: 'Box' }] });
  categoriesService.getFields.mockResolvedValue({ data: [NAME_FIELD] });
  entriesService.delete.mockResolvedValue({ data: { message: 'Item deleted' } });
  entriesService.update.mockResolvedValue({ data: other });
});

describe('deleting an item', () => {
  it('names the item in an in-page dialog and sends nothing until confirmed', async () => {
    const wrapper = await mountCategory('c-screw', [screw]);
    const button = wrapper.get('tbody button[title="Delete"]');
    expect(button.attributes('aria-label')).toBe('Delete M3 x 10');
    await button.trigger('click');
    expect(confirmDialog(wrapper).text()).toContain('Delete "M3 x 10"?');
    expect(entriesService.delete).not.toHaveBeenCalled();
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it('keeps the item when the dialog is cancelled', async () => {
    const wrapper = await mountCategory('c-screw', [screw]);
    await wrapper.get('tbody button[title="Delete"]').trigger('click');
    await cancelButton(wrapper).trigger('click');
    await flushPromises();
    expect(entriesService.delete).not.toHaveBeenCalled();
    expect(entriesService.getAll).toHaveBeenCalledTimes(1);
  });

  it('deletes the entry, then reloads the list', async () => {
    const wrapper = await mountCategory('c-screw', [screw]);
    entriesService.getAll.mockResolvedValue({ data: [] });
    await wrapper.get('tbody button[title="Delete"]').trigger('click');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(entriesService.delete).toHaveBeenCalledTimes(1);
    expect(entriesService.delete).toHaveBeenCalledWith('screw-1');
    expect(entriesService.getAll).toHaveBeenCalledTimes(2);
    expect(wrapper.findAll('tbody tr')).toHaveLength(0);
    expect(toastTexts(wrapper)).toEqual([]);
  });

  it('shows why a delete failed and keeps the item listed', async () => {
    const wrapper = await mountCategory('c-screw', [screw]);
    entriesService.delete.mockRejectedValue({ response: { status: 500, data: { error: 'Internal server error' } } });
    await wrapper.get('tbody button[title="Delete"]').trigger('click');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toEqual(['Internal server error']);
    expect(wrapper.findAll('tbody tr')).toHaveLength(1);
    expect(window.alert).not.toHaveBeenCalled();
  });
});

describe('saving an item', () => {
  it('shows the failure in the page and keeps the form open with its values', async () => {
    const wrapper = await mountCategory('c-other', [other]);
    entriesService.update.mockRejectedValue({ response: { status: 409, data: { error: 'Request conflicts with existing data' } } });
    await wrapper.get('tbody button[title="Edit"]').trigger('click');
    await flushPromises();
    await wrapper.get('form.modal-form').trigger('submit');
    await flushPromises();
    expect(toastTexts(wrapper)).toEqual(['Request conflicts with existing data']);
    expect(wrapper.find('form.modal-form').exists()).toBe(true);
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('falls back to a clear message when the server cannot be reached', async () => {
    const wrapper = await mountCategory('c-other', [other]);
    entriesService.update.mockRejectedValue(Object.assign(new Error('Network Error'), { request: {} }));
    await wrapper.get('tbody button[title="Edit"]').trigger('click');
    await flushPromises();
    await wrapper.get('form.modal-form').trigger('submit');
    await flushPromises();
    expect(toastTexts(wrapper)).toEqual(['Could not reach the server. Check your connection and try again.']);
  });
});
