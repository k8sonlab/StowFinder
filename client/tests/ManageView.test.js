import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import ManageView from '../src/views/ManageView.vue';
import { authService, backupService, categoriesService, enumsService } from '../src/services/api.js';
import { resetAuth, useAuth } from '../src/composables/useAuth.js';
import { resetNotifications } from '../src/composables/useNotifications.js';
import { confirmButton, mountWithHost } from './helpers.js';

vi.mock('../src/services/api.js', () => ({
  backupService: { download: vi.fn(), restore: vi.fn() },
  authService: { getSession: vi.fn() },
  setUnauthorizedHandler: vi.fn(),
  categoriesService: { getAll: vi.fn(), create: vi.fn(), delete: vi.fn() },
  enumsService: { getValues: vi.fn(), createValue: vi.fn(), deleteValue: vi.fn() }
}));

beforeEach(() => {
  vi.clearAllMocks();
  resetAuth();
  resetNotifications();
  categoriesService.getAll.mockResolvedValue({ data: [] });
  enumsService.getValues.mockResolvedValue({ data: ['Acme Oil'] });
  enumsService.createValue.mockResolvedValue({ data: {} });
  enumsService.deleteValue.mockResolvedValue({ data: {} });
});

describe('ManageView', () => {
  it('no longer has a Parameter Options section', async () => {
    const wrapper = mountWithHost(ManageView);
    await flushPromises();
    expect(wrapper.text()).not.toContain('Parameter Options');
  });

  it('manages Oil/Paste company and type options', async () => {
    const wrapper = mountWithHost(ManageView);
    await flushPromises();
    await wrapper.findAll('.family-bar button').find((b) => b.text().includes('Oil/Paste')).trigger('click');
    const card = wrapper.get('.manage-section--oil');
    expect(card.findAll('.choice').map((b) => b.text())).toEqual(['Company', 'Type']);
    await card.findAll('.choice')[0].trigger('click');
    await flushPromises();
    expect(enumsService.getValues).toHaveBeenCalledWith('oil_paste_company');
    expect(card.text()).toContain('Acme Oil');
    await card.get('input').setValue('Other Oil');
    await card.get('button.btn-primary').trigger('click');
    await flushPromises();
    expect(enumsService.createValue).toHaveBeenCalledWith('oil_paste_company', 'Other Oil');
    await card.get('button.btn-icon').trigger('click');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(enumsService.deleteValue).toHaveBeenCalledWith('oil_paste_company', 'Acme Oil');
  });

  it('downloads a backup and only restores after confirmation', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:backup');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    backupService.download.mockResolvedValue({ data: new Blob(['{}']) });
    backupService.restore.mockResolvedValue({ data: {} });
    const wrapper = mountWithHost(ManageView);
    await flushPromises();
    await wrapper.findAll('.family-bar button').find((b) => b.text().includes('Backup')).trigger('click');

    await wrapper.findAll('button').find((b) => b.text() === 'Download backup').trigger('click');
    await flushPromises();
    expect(backupService.download).toHaveBeenCalledWith(false);
    expect(click).toHaveBeenCalled();

    const restoreButton = wrapper.findAll('button').find((b) => b.text() === 'Restore from file');
    expect(restoreButton.attributes('disabled')).toBeDefined();
    const file = new File(['{}'], 'backup.json', { type: 'application/json' });
    const input = wrapper.get('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [file] });
    await input.trigger('change');
    await restoreButton.trigger('click');
    expect(backupService.restore).not.toHaveBeenCalled();
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(backupService.restore).toHaveBeenCalledWith(file, false);
    expect(authService.getSession).not.toHaveBeenCalled();
    click.mockRestore();
  });

  it('adds accounts to the download when asked, and names the file so', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:backup');
    URL.revokeObjectURL = vi.fn();
    const anchors = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function record() { anchors.push(this.download); });
    backupService.download.mockResolvedValue({ data: new Blob(['{}']) });
    const wrapper = mountWithHost(ManageView);
    await flushPromises();
    await wrapper.findAll('.family-bar button').find((b) => b.text().includes('Backup')).trigger('click');
    expect(wrapper.text()).toContain('contains every password hash');
    await wrapper.findAll('input[type="checkbox"]')[0].setValue(true);
    await wrapper.findAll('button').find((b) => b.text() === 'Download backup').trigger('click');
    await flushPromises();
    expect(backupService.download).toHaveBeenCalledWith(true);
    expect(anchors[0]).toMatch(/^inventory-backup-with-accounts-/);
    click.mockRestore();
  });

  it('restores accounts only when ticked, warns about the sign-out, and then checks who is signed in', async () => {
    backupService.restore.mockResolvedValue({ data: {} });
    authService.getSession.mockResolvedValue({ data: { login_enabled: true, anonymous_access: 'admin', access: 'none', user: null, oidc: { enabled: false, provider: null, linked_email: null } } });
    Object.assign(useAuth().state, { loaded: true, login_enabled: true, access: 'admin', user: { id: 'u', username: 'boss', role: 'admin' } });
    const wrapper = mountWithHost(ManageView);
    await flushPromises();
    await wrapper.findAll('.family-bar button').find((b) => b.text().includes('Backup')).trigger('click');
    const file = new File(['{}'], 'backup.json', { type: 'application/json' });
    const input = wrapper.get('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [file] });
    await input.trigger('change');
    await wrapper.findAll('input[type="checkbox"]')[1].setValue(true);
    await wrapper.findAll('button').find((b) => b.text() === 'Restore from file').trigger('click');
    expect(wrapper.get('.confirm-box').text()).toContain('everybody, including you, will be signed out');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(backupService.restore).toHaveBeenCalledWith(file, true);
    expect(authService.getSession).toHaveBeenCalled();
    expect(useAuth().needsLogin.value).toBe(true);
    // Nobody is signed in any more, so the backup section closes
    expect(wrapper.text()).toContain('Choose what you want to manage');
  });
});
