import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory } from 'vue-router';
import { createAppRouter } from '../src/router.js';
import ManageView from '../src/views/ManageView.vue';
import { categoriesService } from '../src/services/api.js';
import { resetAuth, useAuth } from '../src/composables/useAuth.js';

vi.mock('../src/services/api.js', () => ({
  categoriesService: { getAll: vi.fn(), getFields: vi.fn(), create: vi.fn(), update: vi.fn(), createField: vi.fn() },
  fieldsService: { addOption: vi.fn(), update: vi.fn(), remove: vi.fn(), renameOption: vi.fn(), removeOption: vi.fn() },
  backupService: { download: vi.fn(), restore: vi.fn() }
}));

async function mountAt(path) {
  const router = createAppRouter(createMemoryHistory());
  router.push(path);
  await router.isReady();
  const wrapper = mount(ManageView, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetAuth();
  categoriesService.getAll.mockResolvedValue({ data: [{ id: 'c1', name: 'Screws' }] });
  categoriesService.getFields.mockResolvedValue({ data: [] });
});

describe('manage sections in the address', () => {
  it('opens the categories at /manage', async () => {
    const { wrapper } = await mountAt('/manage');
    expect(wrapper.get('.manage-section h2').text()).toContain('Categories');
  });

  it('opens categories and backup directly', async () => {
    expect((await mountAt('/manage/categories')).wrapper.get('.manage-section h2').text()).toContain('Categories');
    expect((await mountAt('/manage/backup')).wrapper.get('.manage-section h2').text()).toContain('Backup');
  });

  it('follows the address when it changes and ignores unknown sections', async () => {
    const { wrapper, router } = await mountAt('/manage/categories');
    await router.push('/manage/backup');
    await flushPromises();
    expect(wrapper.get('.manage-section h2').text()).toContain('Backup');
    await router.push('/manage/nonsense');
    await flushPromises();
    expect(wrapper.get('.manage-section h2').text()).toContain('Categories');
  });
});

describe('backups are for administrators only', () => {
  const asWriter = () => Object.assign(useAuth().state, { loaded: true, access: 'write' });

  it('leaves the backup button out of the section bar', async () => {
    asWriter();
    const { wrapper } = await mountAt('/manage');
    const labels = wrapper.findAll('.family-bar button').map((button) => button.text());
    expect(labels.some((label) => label.includes('Backup'))).toBe(false);
    expect(labels.some((label) => label.includes('Categories'))).toBe(true);
  });

  it('does not open backup from the address either', async () => {
    asWriter();
    const { wrapper } = await mountAt('/manage/backup');
    expect(wrapper.get('.manage-section h2').text()).toContain('Categories');
    expect(wrapper.text()).not.toContain('Download backup');
  });

  it('closes the backup section when administrator rights are lost', async () => {
    const { wrapper } = await mountAt('/manage/backup');
    expect(wrapper.text()).toContain('Download backup');
    asWriter();
    await flushPromises();
    expect(wrapper.text()).not.toContain('Download backup');
    expect(wrapper.get('.manage-section h2').text()).toContain('Categories');
  });
});
