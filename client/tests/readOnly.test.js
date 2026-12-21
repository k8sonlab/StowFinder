import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { RouterView, createMemoryHistory } from 'vue-router';
import { createAppRouter } from '../src/router.js';
import ItemsView from '../src/views/ItemsView.vue';
import ItemsTable from '../src/components/ItemsTable.vue';
import QuantityEditor from '../src/components/QuantityEditor.vue';
import ManageView from '../src/views/ManageView.vue';
import { categoriesService, enumsService, entriesService, locationsService, photosService } from '../src/services/api.js';
import { resetAuth, useAuth } from '../src/composables/useAuth.js';
import { resetNotifications } from '../src/composables/useNotifications.js';

vi.mock('../src/services/api.js', () => ({
  entriesService: { getAll: vi.fn(), updateQuantity: vi.fn() },
  categoriesService: { getAll: vi.fn(), getFields: vi.fn().mockResolvedValue({ data: [] }) },
  enumsService: { getValues: vi.fn() },
  locationsService: { getBoxes: vi.fn(), getShelves: vi.fn() },
  photosService: { getAll: vi.fn(), getById: vi.fn(), getLocator: vi.fn(), imageUrl: (id) => `/img/${id}` }
}));

enableAutoUnmount(afterEach);

const screw = { id: 's1', source_type: 'screw', category_id: 'c-screw', size: 'M3', quantity: 4, storage_id: 'S1-B1', notes: '' };
const PHOTO = { id: 'p1', caption: 'Wall', version: 1, hotspots: [{ id: 'h1', x: 0.1, y: 0.1, w: 0.3, h: 0.3, target_type: 'none', target_id: null, label: 'Top', target_name: null, broken: false }] };

const setAccess = (access) => { useAuth().state.access = access; };

async function openRoute(path) {
  const router = createAppRouter(createMemoryHistory());
  router.push(path);
  await router.isReady();
  const wrapper = mount(defineComponent({ render: () => h(RouterView) }), { global: { plugins: [router] }, attachTo: document.body });
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetAuth();
  resetNotifications();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  entriesService.getAll.mockResolvedValue({ data: [screw] });
  categoriesService.getAll.mockResolvedValue({ data: [{ id: 'c-screw', name: 'Screws' }] });
  enumsService.getValues.mockResolvedValue({ data: ['M3'] });
  locationsService.getBoxes.mockResolvedValue({ data: [] });
  locationsService.getShelves.mockResolvedValue({ data: [] });
  photosService.getAll.mockResolvedValue({ data: [{ id: 'p1', caption: 'Wall', version: 1, hotspot_count: 1 }] });
  photosService.getById.mockResolvedValue({ data: JSON.parse(JSON.stringify(PHOTO)) });
  photosService.getLocator.mockResolvedValue({ data: [] });
});

describe.each([['write'], ['admin']])('with %s access', (access) => {
  beforeEach(() => setAccess(access));

  it('shows the item buttons', async () => {
    const wrapper = mount(ItemsView, { props: { selectedCategory: 'c-screw' } });
    await flushPromises();
    expect(wrapper.text()).toContain('+ Add Item');
    expect(wrapper.text()).toContain('+ Add Multiple');
    expect(wrapper.find('button[title="Edit"]').exists()).toBe(true);
    expect(wrapper.find('button[title="Delete"]').exists()).toBe(true);
    expect(wrapper.get('button.quantity-button').attributes('disabled')).toBeUndefined();
  });
});

describe('with read-only access', () => {
  beforeEach(() => setAccess('read'));

  it('hides Add Item and Add Multiple, and the Edit and Delete buttons of every row', async () => {
    const wrapper = mount(ItemsView, { props: { selectedCategory: 'c-screw' } });
    await flushPromises();
    expect(wrapper.text()).not.toContain('+ Add Item');
    expect(wrapper.text()).not.toContain('+ Add Multiple');
    expect(wrapper.find('tbody tr').exists()).toBe(true);
    expect(wrapper.find('button[title="Edit"]').exists()).toBe(false);
    expect(wrapper.find('button[title="Delete"]').exists()).toBe(false);
  });

  it('still lets a reader open the notes of an item', () => {
    const wrapper = mount(ItemsTable, { props: { items: [{ ...screw, notes: 'spare' }], categoryId: 'c-screw', categoryName: 'Screws', modelValue: 1 } });
    expect(wrapper.find('button.notes-btn').exists()).toBe(true);
  });

  it('shows the quantity but does not let it be edited', async () => {
    const wrapper = mount(QuantityEditor, { props: { item: screw } });
    const button = wrapper.get('button.quantity-button');
    expect(button.text()).toBe('4');
    expect(button.attributes('disabled')).toBeDefined();
    expect(button.attributes('title')).toBe('Read-only access');
    await button.trigger('click');
    expect(wrapper.find('input').exists()).toBe(false);
    expect(entriesService.updateQuantity).not.toHaveBeenCalled();
  });

  it('hides the add and delete controls on the Manage page', async () => {
    const wrapper = mount(ManageView);
    await flushPromises();
    const tab = (label) => wrapper.findAll('.family-bar button').find((b) => b.text().includes(label));
    await tab('Screw').trigger('click');
    await wrapper.findAll('.choice').find((b) => b.text() === 'Size').trigger('click');
    await flushPromises();
    expect(wrapper.find('.manage-item').exists()).toBe(true);
    expect(wrapper.find('.manage-form').exists()).toBe(false);
    expect(wrapper.find('.manage-item button').exists()).toBe(false);

    await tab('Categories').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Screws');
    expect(wrapper.find('.manage-form').exists()).toBe(false);
    expect(wrapper.find('.manage-item button').exists()).toBe(false);
  });

  it('hides uploading and deleting on the photo list', async () => {
    const wrapper = await openRoute('/photos');
    expect(wrapper.text()).toContain('Wall');
    expect(wrapper.find('form.upload').exists()).toBe(false);
    expect(wrapper.find('.card button.btn-icon').exists()).toBe(false);
  });

  it('hides editing squares on a photo', async () => {
    const wrapper = await openRoute('/photos/p1');
    expect(wrapper.text()).toContain('Wall');
    expect(wrapper.find('.bar-actions button').exists()).toBe(false);
  });
});

describe('with write access on the photo pages', () => {
  it('offers uploading, deleting and editing squares', async () => {
    const list = await openRoute('/photos');
    expect(list.find('form.upload').exists()).toBe(true);
    expect(list.find('.card button.btn-icon').exists()).toBe(true);
    const detail = await openRoute('/photos/p1');
    expect(detail.get('.bar-actions button').text()).toContain('Edit squares');
  });
});
