import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory } from 'vue-router';
import { createAppRouter } from '../src/router.js';
import App from '../src/App.vue';
import { cycleTheme, initTheme, setTheme, useTheme } from '../src/composables/useTheme.js';
import { categoriesService } from '../src/services/api.js';

vi.mock('../src/services/api.js', () => ({ categoriesService: { getAll: vi.fn(), getFields: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../src/views/ItemsView.vue', () => ({ default: { render: () => null } }));
vi.mock('../src/views/LocationsManageView.vue', () => ({ default: { render: () => null } }));
vi.mock('../src/views/ManageView.vue', () => ({ default: { render: () => null } }));

const root = document.documentElement;

beforeEach(() => {
  window.localStorage.clear();
  setTheme('auto');
  window.localStorage.clear();
});

describe('theme', () => {
  it('starts on auto, which leaves the system setting in charge', () => {
    initTheme();
    expect(useTheme().theme.value).toBe('auto');
    expect(root.hasAttribute('data-theme')).toBe(false);
  });

  it('cycles auto -> light -> dark -> auto and remembers the choice', () => {
    cycleTheme();
    expect(root.getAttribute('data-theme')).toBe('light');
    expect(window.localStorage.getItem('inventory-theme')).toBe('light');
    cycleTheme();
    expect(root.getAttribute('data-theme')).toBe('dark');
    cycleTheme();
    expect(root.hasAttribute('data-theme')).toBe(false);
    expect(window.localStorage.getItem('inventory-theme')).toBe('auto');
  });

  it('restores the saved choice and ignores unknown values', () => {
    window.localStorage.setItem('inventory-theme', 'dark');
    initTheme();
    expect(root.getAttribute('data-theme')).toBe('dark');
    window.localStorage.setItem('inventory-theme', 'purple');
    initTheme();
    expect(root.hasAttribute('data-theme')).toBe(false);
  });

  it('still works when storage is blocked', () => {
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => setTheme('dark')).not.toThrow();
    expect(root.getAttribute('data-theme')).toBe('dark');
    blocked.mockRestore();
  });

  it('is changed from the settings menu', async () => {
    categoriesService.getAll.mockResolvedValue({ data: [] });
    const router = createAppRouter(createMemoryHistory());
    router.push('/items');
    await router.isReady();
    const wrapper = mount(App, { global: { plugins: [router] } });
    await flushPromises();
    await wrapper.get('.settings-toggle').trigger('click');
    const option = (label) => wrapper.findAll('.theme-option').find((o) => o.text() === label);
    expect(option('Auto').attributes('aria-checked')).toBe('true');
    await option('Dark').trigger('click');
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(option('Dark').attributes('aria-checked')).toBe('true');
    await option('Light').trigger('click');
    expect(root.getAttribute('data-theme')).toBe('light');
    await option('Auto').trigger('click');
    expect(root.hasAttribute('data-theme')).toBe(false);
  });
});
