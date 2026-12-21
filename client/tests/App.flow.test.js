import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory } from 'vue-router';
import { createAppRouter } from '../src/router.js';
import App from '../src/App.vue';
import { entriesService, categoriesService, locationsService } from '../src/services/api.js';
import { resetNotifications } from '../src/composables/useNotifications.js';

vi.mock('../src/services/api.js', () => ({
  entriesService: { getAll: vi.fn(), update: vi.fn(), create: vi.fn(), delete: vi.fn(), updateQuantity: vi.fn() },
  categoriesService: { getAll: vi.fn(), getFields: vi.fn().mockResolvedValue({ data: [] }) },
  authService: { getSession: () => Promise.resolve({ data: { login_enabled: false, anonymous_access: 'admin', access: 'admin', user: null } }) },
  setUnauthorizedHandler: () => {},
  locationsService: { getBoxes: vi.fn() }
}));

enableAutoUnmount(afterEach);

// The whole app (router, navigation, items view, table) with only the API faked
const CATEGORIES = [
  { id: 'c-screw', name: 'Screws', emoji: '🔩' }, { id: 'c-battery', name: 'Batteries', emoji: '🔋' }, { id: 'c-empty', name: 'Cables' }
];
const text = (key, label, extra = {}) => ({ id: `f-${key}`, key, label, type: 'text', is_important: false, options: [], ...extra });
const FIELDS = {
  'c-screw': [text('size', 'Size', { is_important: true }), text('length', 'Length')],
  'c-battery': [text('company', 'Company', { is_important: true }), { ...text('mah', 'Capacity'), type: 'integer' }],
  'c-empty': []
};
const entry = (category, values, quantity = 1) => ({
  id: `${category}-${Math.random()}`, category_id: category, category_name: category, quantity, storage_id: 'S1',
  notes: '', display_name: Object.values(values)[0], values
});
const ROWS = {
  'c-screw': [entry('c-screw', { size: 'M10', length: '5' }, 5), entry('c-screw', { size: 'M3', length: '8' }, 1), entry('c-screw', { size: 'M4', length: '9' }, 3)],
  'c-battery': [entry('c-battery', { company: 'Varta', mah: 1 }), entry('c-battery', { company: 'Duracell', mah: 2 })],
  'c-empty': []
};

async function mountApp(path = '/items') {
  const router = createAppRouter(createMemoryHistory());
  router.push(path);
  await router.isReady();
  const wrapper = mount(App, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
}

const goTo = async (wrapper, label) => {
  await wrapper.findAll('nav a').find((link) => link.text().includes(label)).trigger('click');
  await flushPromises();
};
const active = (wrapper) => wrapper.get('th.active').text().replace(/\s+/g, ' ').trim();
const headers = (wrapper) => wrapper.findAll('thead th').map((th) => th.text().replace(/[↑↓]/g, '').replace(/\s+/g, ' ').trim());
const column = (wrapper, label) => wrapper.findAll(`tbody td[data-label="${label}"]`).map((cell) => cell.text());

beforeEach(() => {
  vi.clearAllMocks();
  resetNotifications();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  categoriesService.getAll.mockResolvedValue({ data: CATEGORIES });
  categoriesService.getFields.mockImplementation(async (id) => ({ data: FIELDS[id] }));
  locationsService.getBoxes.mockResolvedValue({ data: [] });
  entriesService.getAll.mockImplementation(async ({ category_id: categoryId }) => ({
    data: categoryId ? ROWS[categoryId] : Object.values(ROWS).flat()
  }));
});

describe('switching categories in the app', () => {
  it('shows each category with the columns of its own fields, sorted by its important field', async () => {
    const { wrapper } = await mountApp('/items');
    await goTo(wrapper, 'Screws');
    expect(headers(wrapper)).toEqual(['Size', 'Length', 'Container', 'Qty', 'Notes', 'Actions']);
    expect(active(wrapper)).toBe('Size ↑');
    expect(column(wrapper, 'Size')).toEqual(['M3', 'M4', 'M10']);
    await goTo(wrapper, 'Batteries');
    expect(headers(wrapper)).toEqual(['Company', 'Capacity', 'Container', 'Qty', 'Notes', 'Actions']);
    expect(active(wrapper)).toBe('Company ↑');
    expect(column(wrapper, 'Company')).toEqual(['Duracell', 'Varta']);
  });

  it('opens straight on a category and from the summary tiles', async () => {
    const { wrapper } = await mountApp('/items/batteries');
    expect(column(wrapper, 'Company')).toEqual(['Duracell', 'Varta']);
    const summary = await mountApp('/items');
    expect(summary.wrapper.findAll('.summary-card').map((card) => card.text())).toEqual(expect.arrayContaining([expect.stringContaining('🔋 Batteries')]));
    await summary.wrapper.findAll('.summary-card').find((card) => card.text().includes('Screws')).trigger('click');
    await flushPromises();
    expect(headers(summary.wrapper)).toContain('Length');
    expect(categoriesService.getFields).toHaveBeenCalledWith('c-screw');
  });

  it('forgets a column chosen in one category when moving to another, and when coming back', async () => {
    const { wrapper } = await mountApp('/items');
    await goTo(wrapper, 'Screws');
    await wrapper.findAll('th.sortable').find((th) => th.text().startsWith('Qty')).trigger('click');
    expect(active(wrapper)).toBe('Qty ↑');
    await goTo(wrapper, 'Batteries');
    expect(active(wrapper)).toBe('Company ↑');
    await goTo(wrapper, 'Screws');
    expect(active(wrapper)).toBe('Size ↑');
  });

  it('keeps the default while the list is still loading after a switch', async () => {
    const { wrapper } = await mountApp('/items');
    await goTo(wrapper, 'Screws');
    let release;
    entriesService.getAll.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    await goTo(wrapper, 'Batteries');
    release({ data: ROWS['c-battery'] });
    await flushPromises();
    expect(active(wrapper)).toBe('Company ↑');
    expect(column(wrapper, 'Company')).toEqual(['Duracell', 'Varta']);
  });
});
