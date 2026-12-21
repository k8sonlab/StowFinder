import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import ItemsView from '../src/views/ItemsView.vue';
import { categoriesService, entriesService, locationsService } from '../src/services/api.js';
import { resetNotifications } from '../src/composables/useNotifications.js';
import { NAME_FIELD, entry, mountWithHost, toastTexts } from './helpers.js';

vi.mock('../src/services/api.js', () => ({
  entriesService: { getAll: vi.fn(), update: vi.fn(), create: vi.fn(), delete: vi.fn(), updateQuantity: vi.fn() },
  categoriesService: { getAll: vi.fn(), getFields: vi.fn() },
  locationsService: { getBoxes: vi.fn() },
  fieldsService: { addOption: vi.fn() }
}));

enableAutoUnmount(afterEach);

const CATEGORIES = [{ id: 'c1', name: 'Screws', emoji: '🔩' }, { id: 'c2', name: 'Cables' }];

beforeEach(() => {
  vi.clearAllMocks();
  resetNotifications();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  categoriesService.getAll.mockResolvedValue({ data: CATEGORIES });
  categoriesService.getFields.mockResolvedValue({ data: [NAME_FIELD] });
  locationsService.getBoxes.mockResolvedValue({ data: [{ id: 'b1', storage_id: 'S1-B1', box_name: 'Drawer', shelf_code: 'S1' }] });
  entriesService.getAll.mockResolvedValue({ data: [entry('e1', 'M3 screw'), entry('e2', 'Cable', { category_id: 'c2', category_name: 'Cables' })] });
  entriesService.create.mockResolvedValue({ data: {} });
});

async function mountView(category = null) {
  const wrapper = mountWithHost(ItemsView, { selectedCategory: category });
  await flushPromises();
  return wrapper;
}

describe('the items list', () => {
  it('shows category tiles with their emoji and counts when no category is open', async () => {
    const wrapper = await mountView();
    expect(categoriesService.getFields).not.toHaveBeenCalled();
    expect(wrapper.findAll('.summary-card').map((card) => card.text())).toEqual(['🔩 Screws1items', 'Cables1items']);
    expect(wrapper.find('table').exists()).toBe(false);
  });

  it('opens a category from its tile: loads its fields and its items', async () => {
    const wrapper = await mountView();
    await wrapper.get('.summary-card').trigger('click');
    await flushPromises();
    expect(categoriesService.getFields).toHaveBeenCalledWith('c1');
    expect(entriesService.getAll).toHaveBeenLastCalledWith({ search: '', category_id: 'c1' });
    expect(wrapper.get('thead').text()).toContain('Name');
  });

  it('loads the fields again when another category is chosen in the list', async () => {
    const wrapper = await mountView('c1');
    await wrapper.get('.search-bar select').setValue('c2');
    await flushPromises();
    expect(categoriesService.getFields).toHaveBeenLastCalledWith('c2');
    expect(entriesService.getAll).toHaveBeenLastCalledWith({ search: '', category_id: 'c2' });
  });

  it('shows the emoji in the category list and says when fields cannot be loaded', async () => {
    categoriesService.getFields.mockRejectedValue({ response: { data: { error: 'No fields' } } });
    const wrapper = await mountView('c1');
    expect(wrapper.findAll('.search-bar option').map((option) => option.text())).toEqual(['All Categories', '🔩 Screws', 'Cables']);
    expect(toastTexts(wrapper)).toEqual(['No fields']);
  });

  it('asks about the open category when the screen changes while fields load', async () => {
    let release;
    categoriesService.getFields.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    const wrapper = await mountView('c1');
    await wrapper.get('.search-bar select').setValue('c2');
    await flushPromises();
    release({ data: [{ ...NAME_FIELD, key: 'late', label: 'Late' }] });
    await flushPromises();
    expect(wrapper.text()).not.toContain('Late');
  });
});

describe('adding items', () => {
  it('opens the entry form on the open category and reloads after saving', async () => {
    const wrapper = await mountView('c1');
    await wrapper.get('.search-bar .btn-primary').trigger('click');
    await flushPromises();
    expect(wrapper.find('form.modal-form').exists()).toBe(true);
    expect(wrapper.find('select[aria-label="Category"]').exists()).toBe(false);
    await wrapper.get('[aria-label="Name"]').setValue('M4 screw');
    await wrapper.get('[aria-label="Container"]').setValue('b1');
    await wrapper.get('form.modal-form').trigger('submit');
    await flushPromises();
    expect(entriesService.create).toHaveBeenCalledWith(expect.objectContaining({ category_id: 'c1', container_id: 'b1', values: { name: 'M4 screw' } }));
    expect(wrapper.find('form.modal-form').exists()).toBe(false);
    expect(entriesService.getAll).toHaveBeenCalledTimes(2);
  });

  it('opens the bulk dialog on the open category', async () => {
    const wrapper = await mountView('c1');
    await wrapper.findAll('.search-bar .btn-primary')[1].trigger('click');
    await flushPromises();
    expect(wrapper.findAll('.bulk-table tbody tr')).toHaveLength(2);
  });

  it('filters by the location and container parts of the code', async () => {
    entriesService.getAll.mockResolvedValue({ data: [entry('e1', 'One', { storage_id: 'S1-B1' }), entry('e2', 'Two', { storage_id: 'S2-B1' })] });
    const wrapper = await mountView('c1');
    await wrapper.get('[aria-label="Filter by location"]').setValue('S2');
    expect(wrapper.text()).toContain('Two');
    expect(wrapper.text()).not.toContain('One');
    expect(wrapper.get('[aria-label="Filter by container"]').attributes('placeholder')).toBe('Container (e.g. B03)');
  });
});

describe('dropdown values added in a form', () => {
  it('are offered by the next form of the same category', async () => {
    const dropdown = { id: 'f-size', category_id: 'c1', key: 'size', label: 'Size', type: 'dropdown', is_important: true, options: [{ value: 'M3' }] };
    categoriesService.getFields.mockResolvedValue({ data: [dropdown] });
    const wrapper = await mountView('c1');
    await wrapper.get('.search-bar .btn-primary').trigger('click');
    await flushPromises();
    wrapper.findComponent({ name: 'EntryFormModal' }).vm.$emit('option-added', dropdown, 'M4');
    wrapper.findComponent({ name: 'EntryFormModal' }).vm.$emit('option-added', dropdown, 'M4');
    await wrapper.get('button.btn-secondary').trigger('click');
    await wrapper.get('.search-bar .btn-primary').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('form.modal-form option').map((option) => option.text())).toEqual(['-- Select Size --', '-- New entry --', 'M3', 'M4', '-- Select Container --', 'S1-B1 - Drawer (S1)']);
    expect(categoriesService.getFields).toHaveBeenCalledTimes(1);
    await wrapper.get('button.btn-secondary').trigger('click');
    await wrapper.findAll('.search-bar .btn-primary')[1].trigger('click');
    await flushPromises();
    wrapper.findComponent({ name: 'BulkEntryFormModal' }).vm.$emit('option-added', dropdown, 'M5');
    expect(wrapper.findComponent({ name: 'BulkEntryFormModal' }).exists()).toBe(true);
  });
});
