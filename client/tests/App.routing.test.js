import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { h } from 'vue';
import { createMemoryHistory } from 'vue-router';
import { createAppRouter } from '../src/router.js';
import App from '../src/App.vue';
import { categoriesService } from '../src/services/api.js';
import { categoriesChanged } from '../src/composables/categoryChanges.js';

vi.mock('../src/services/api.js', () => ({
  categoriesService: { getAll: vi.fn(), getFields: vi.fn().mockResolvedValue({ data: [] }) },
  authService: { getSession: () => Promise.resolve({ data: { login_enabled: false, anonymous_access: 'admin', access: 'admin', user: null } }) },
  setUnauthorizedHandler: () => {}
}));

// Lightweight stand-ins so these tests cover routing only
vi.mock('../src/views/ItemsView.vue', () => ({
  default: {
    name: 'ItemsViewStub',
    props: { selectedCategory: { type: [Number, String], default: null } },
    emits: ['select-category'],
    setup(props, { emit }) {
      return () => h('div', { class: 'items-stub' }, [
        h('span', { class: 'selected' }, String(props.selectedCategory)),
        h('button', { class: 'open-nuts', onClick: () => emit('select-category', 'c-nut') }, 'open')
      ]);
    }
  }
}));
vi.mock('../src/views/LocationsManageView.vue', () => ({ default: { name: 'LocationsStub', render: () => h('div', { class: 'locations-stub' }) } }));
vi.mock('../src/views/ManageView.vue', () => ({ default: { name: 'ManageStub', render: () => h('div', { class: 'manage-stub' }) } }));

const CATEGORIES = [
  { id: 'c-screw', name: 'Screws' },
  { id: 'c-nut', name: 'Nuts' },
  { id: 'c-washer', name: 'Washers & Bearings' }
];

async function mountAt(path) {
  const router = createAppRouter(createMemoryHistory());
  router.push(path);
  await router.isReady();
  const wrapper = mount(App, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
}

// The link text without its leading emoji
const linkName = (link) => link.text().replace(link.get('.emoji').text(), '');
const activeLinks = (wrapper) => wrapper.findAll('nav a.active').map(linkName);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  categoriesService.getAll.mockResolvedValue({ data: CATEGORIES });
});

describe('settings menu', () => {
  const toggle = (wrapper) => wrapper.get('.settings-toggle');
  const panelLinks = (wrapper) => wrapper.findAll('.settings-panel a').map((link) => [link.text(), link.attributes('href')]);

  it('is closed at first and lists the management pages when opened', async () => {
    const { wrapper } = await mountAt('/items');
    expect(wrapper.find('.settings-panel').exists()).toBe(false);
    expect(toggle(wrapper).attributes('aria-expanded')).toBe('false');
    await toggle(wrapper).trigger('click');
    expect(toggle(wrapper).attributes('aria-expanded')).toBe('true');
    expect(panelLinks(wrapper)).toEqual([
      ['Manage Locations', '/locations'],
      ['Location photos', '/photos'],
      ['Categories', '/manage/categories'],
      ['Backup & restore', '/manage/backup']
    ]);
  });

  it('closes on Escape, on an outside click and after choosing a page', async () => {
    const { wrapper, router } = await mountAt('/items');
    await toggle(wrapper).trigger('click');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flushPromises();
    expect(wrapper.find('.settings-panel').exists()).toBe(false);

    await toggle(wrapper).trigger('click');
    document.body.click();
    await flushPromises();
    expect(wrapper.find('.settings-panel').exists()).toBe(false);

    await toggle(wrapper).trigger('click');
    await wrapper.findAll('.settings-panel a')[0].trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/locations');
    expect(wrapper.find('.settings-panel').exists()).toBe(false);
  });

  it('marks the cog while a page from the menu is open', async () => {
    expect(toggle((await mountAt('/items')).wrapper).classes()).not.toContain('active');
    expect(toggle((await mountAt('/locations')).wrapper).classes()).toContain('active');
    expect(toggle((await mountAt('/manage/backup')).wrapper).classes()).toContain('active');
  });
});

describe('category list', () => {
  it('reloads when a category is created, renamed or deleted elsewhere in the app', async () => {
    const { wrapper } = await mountAt('/items');
    const before = categoriesService.getAll.mock.calls.length;
    categoriesService.getAll.mockResolvedValue({ data: [{ id: 'c-new', name: 'Servos' }] });
    categoriesChanged();
    await flushPromises();
    expect(categoriesService.getAll.mock.calls.length).toBeGreaterThan(before);
    expect(wrapper.findAll('nav a').map(linkName)).toContain('Servos');
  });
});

describe('category addresses', () => {
  it('gives categories whose names look alike their own address', async () => {
    categoriesService.getAll.mockResolvedValue({ data: [{ id: 'c-a', name: 'RC Parts' }, { id: 'c-b', name: 'RC-Parts' }, { id: 'c-c', name: '🤖' }] });
    const { wrapper } = await mountAt('/items/rc-parts-2');
    expect(wrapper.findAll('nav a').map((link) => link.attributes('href'))).toEqual(['/items', '/items/rc-parts', '/items/rc-parts-2', '/items/category']);
    expect(wrapper.get('.selected').text()).toBe('c-b');
  });
});

describe('app routing', () => {
  it('shows every category plus the fixed links in the navigation', async () => {
    const { wrapper } = await mountAt('/items');
    expect(wrapper.findAll('nav a').map(linkName)).toEqual([
      'All', 'Screws', 'Nuts', 'Washers & Bearings'
    ]);
    expect(wrapper.findAll('nav a').map((link) => link.attributes('href'))).toEqual([
      '/items', '/items/screws', '/items/nuts', '/items/washers--bearings'
    ]);
  });

  it.each([
    ['/items', 'items-stub', ['All'], 'null'],
    ['/items/nuts', 'items-stub', ['Nuts'], 'c-nut'],
    ['/items/washers--bearings', 'items-stub', ['Washers & Bearings'], 'c-washer'],
    ['/locations', 'locations-stub', [], undefined],
    ['/manage', 'manage-stub', [], undefined]
  ])('%s renders the right view with the right link highlighted', async (path, view, active, selected) => {
    const { wrapper } = await mountAt(path);
    expect(wrapper.find(`.${view}`).exists()).toBe(true);
    expect(activeLinks(wrapper)).toEqual(active);
    if (selected !== undefined) expect(wrapper.get('.selected').text()).toBe(selected);
  });

  it('redirects the root and unknown addresses to the items page', async () => {
    for (const path of ['/', '/nonsense', '/%2Fitems']) {
      const { wrapper, router } = await mountAt(path);
      expect(router.currentRoute.value.fullPath).toBe('/items');
      expect(wrapper.find('.items-stub').exists()).toBe(true);
    }
  });

  it('treats an unknown category slug as no category', async () => {
    const { wrapper } = await mountAt('/items/not-a-category');
    expect(wrapper.get('.selected').text()).toBe('null');
    expect(activeLinks(wrapper)).toEqual([]);
  });

  it('navigates when links are clicked and when the items view selects a category', async () => {
    const { wrapper, router } = await mountAt('/items');
    await router.push('/manage');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/manage');
    await router.push('/items');
    await flushPromises();
    await wrapper.get('.open-nuts').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/items/nuts');
    expect(wrapper.get('.selected').text()).toBe('c-nut');
    router.back();
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/items');
    expect(wrapper.get('.selected').text()).toBe('null');
  });

  it('still shows the app when the categories cannot be loaded', async () => {
    categoriesService.getAll.mockRejectedValue(new Error('offline'));
    const { wrapper } = await mountAt('/items/screws');
    expect(wrapper.find('.items-stub').exists()).toBe(true);
    expect(wrapper.get('.selected').text()).toBe('null');
    expect(wrapper.findAll('nav a').map(linkName)).toEqual(['All']);
  });

  it('renders the first view only once the categories are known', async () => {
    let release;
    categoriesService.getAll.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    const router = createAppRouter(createMemoryHistory());
    router.push('/items/nuts');
    await router.isReady();
    const wrapper = mount(App, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.find('.items-stub').exists()).toBe(false);
    release({ data: CATEGORIES });
    await flushPromises();
    expect(wrapper.get('.selected').text()).toBe('c-nut');
  });
});

describe('category sidebar', () => {
  it('shows each category with its emoji and folds into a menu button', async () => {
    categoriesService.getAll.mockResolvedValue({ data: [{ id: 'c-a', name: 'Servos', emoji: '🤖' }, { id: 'c-b', name: 'Plain' }] });
    const router = createAppRouter(createMemoryHistory());
    router.push('/items');
    await router.isReady();
    const wrapper = mount(App, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.findAll('nav a .emoji').map((emoji) => emoji.text())).toEqual(['🗂️', '🤖', '📁']);
    const toggle = wrapper.get('.sidebar-toggle');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(wrapper.get('nav').classes()).toContain('open');
    await wrapper.findAll('nav a')[1].trigger('click');
    await flushPromises();
    expect(wrapper.get('nav').classes()).not.toContain('open');
    wrapper.unmount();
  });
});
