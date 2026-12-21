import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import SettingsView from '../src/views/SettingsView.vue';
import { authService, settingsService, usersService } from '../src/services/api.js';
import { resetAuth, useAuth } from '../src/composables/useAuth.js';
import { resetNotifications } from '../src/composables/useNotifications.js';
import { cancelButton, confirmButton, mountWithHost, toastTexts } from './helpers.js';

const mockRoute = vi.hoisted(() => ({ query: {} }));
vi.mock('vue-router', () => ({ useRoute: () => mockRoute }));
vi.mock('../src/services/api.js', () => ({
  authService: { getSession: vi.fn(), login: vi.fn(), logout: vi.fn(), changePassword: vi.fn(), unlinkGoogle: vi.fn(), oidcStartUrl: (mode) => `/api/auth/oidc/start?mode=${mode}` },
  usersService: { getAll: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), unlinkGoogle: vi.fn() },
  settingsService: { get: vi.fn(), update: vi.fn() },
  setUnauthorizedHandler: vi.fn()
}));

enableAutoUnmount(afterEach);

const ADMIN = { id: 'u-admin', username: 'boss', role: 'admin', disabled: false };
const READER = { id: 'u-read', username: 'reader', role: 'read', disabled: false };
let users;
let settings;

const asAdmin = (extra = {}) => Object.assign(useAuth().state, { loaded: true, access: 'admin', user: { id: ADMIN.id, username: 'boss', role: 'admin' }, ...extra });
const refusal = (message) => ({ response: { status: 409, data: { error: message } } });

async function mountView() {
  const wrapper = mountWithHost(SettingsView);
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  vi.resetAllMocks();
  resetAuth();
  resetNotifications();
  mockRoute.query = {};
  users = [ADMIN, READER];
  settings = { login_enabled: false, anonymous_access: 'admin' };
  usersService.getAll.mockImplementation(async () => ({ data: users.map((user) => ({ ...user })) }));
  settingsService.get.mockImplementation(async () => ({ data: { ...settings } }));
  settingsService.update.mockImplementation(async (change) => { Object.assign(settings, change); return { data: { ...settings } }; });
  authService.getSession.mockImplementation(async () => ({ data: { ...settings, access: 'admin', user: useAuth().state.user } }));
  usersService.update.mockResolvedValue({});
  usersService.create.mockResolvedValue({});
  usersService.delete.mockResolvedValue({});
  window.prompt = vi.fn();
});

describe('SettingsView for administrators', () => {
  it('lists the accounts with their levels and marks you', async () => {
    asAdmin();
    const wrapper = await mountView();
    const rows = wrapper.findAll('.user');
    expect(rows.map((row) => row.find('strong').text())).toEqual(['boss', 'reader']);
    expect(rows[0].text()).toContain('you');
    expect(wrapper.get('select[aria-label="Access level of reader"]').element.value).toBe('read');
  });

  it('only lets nobody-signed-in visitors see the sign-in hint', async () => {
    Object.assign(useAuth().state, { loaded: true, access: 'read' });
    const wrapper = await mountView();
    expect(wrapper.text()).toContain('Only administrators can change the settings and accounts.');
    expect(usersService.getAll).not.toHaveBeenCalled();
  });

  it('chooses what visitors may do while login is off', async () => {
    asAdmin();
    const wrapper = await mountView();
    expect(wrapper.get('input[value="admin"]').element.checked).toBe(true);
    expect(wrapper.findAll('input[name="anonymous"]').map((input) => input.element.value)).toEqual(['read', 'write', 'admin']);
    await wrapper.get('input[value="write"]').setValue();
    await flushPromises();
    expect(settingsService.update).toHaveBeenCalledWith({ anonymous_access: 'write' });
    await wrapper.get('input[value="read"]').setValue();
    await flushPromises();
    expect(settingsService.update).toHaveBeenCalledWith({ anonymous_access: 'read' });
    expect(toastTexts(wrapper)).toContain('Access without login updated.');
    expect(wrapper.get('input[value="read"]').element.checked).toBe(true);
  });

  it('turns login on only after confirming, and only when an administrator exists', async () => {
    asAdmin();
    const wrapper = await mountView();
    const toggle = wrapper.get('input[role="switch"]');
    expect(toggle.element.disabled).toBe(false);

    await toggle.setValue(true);
    await flushPromises();
    await cancelButton(wrapper).trigger('click');
    await flushPromises();
    expect(settingsService.update).not.toHaveBeenCalled();
    expect(toggle.element.checked).toBe(false);

    await toggle.setValue(true);
    await flushPromises();
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(settingsService.update).toHaveBeenCalledWith({ login_enabled: true });
    expect(toastTexts(wrapper)).toContain('Login is now required.');
    expect(wrapper.text()).toContain('Everyone must sign in');
    expect(wrapper.find('fieldset').exists()).toBe(false);
  });

  it('blocks turning login on until there is an active administrator', async () => {
    users = [READER, { ...ADMIN, disabled: true }];
    asAdmin();
    const wrapper = await mountView();
    expect(wrapper.get('input[role="switch"]').element.disabled).toBe(true);
    expect(wrapper.text()).toContain('Create an administrator account below');
  });

  it('turns login off again without a question and reports a refusal from the server', async () => {
    settings.login_enabled = true;
    asAdmin();
    const wrapper = await mountView();
    await wrapper.get('input[role="switch"]').setValue(false);
    await flushPromises();
    expect(settingsService.update).toHaveBeenCalledWith({ login_enabled: false });
    expect(toastTexts(wrapper)).toContain('Login is now off.');

    settingsService.update.mockRejectedValueOnce(refusal('Create an administrator account before turning login on.'));
    await wrapper.get('input[role="switch"]').setValue(true);
    await flushPromises();
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toContain('Create an administrator account before turning login on.');
  });

  it('adds an account and clears the form', async () => {
    asAdmin();
    const wrapper = await mountView();
    await wrapper.get('#new-username').setValue('newbie');
    await wrapper.get('#new-user-password').setValue('a good password');
    await wrapper.get('#new-user-role').setValue('write');
    await wrapper.get('form.add').trigger('submit');
    await flushPromises();
    expect(usersService.create).toHaveBeenCalledWith({ username: 'newbie', password: 'a good password', role: 'write' });
    expect(wrapper.get('#new-username').element.value).toBe('');
    expect(toastTexts(wrapper)).toContain('Account added.');
  });

  it('shows why an account could not be added', async () => {
    asAdmin();
    usersService.create.mockRejectedValue(refusal('That username is already taken.'));
    const wrapper = await mountView();
    await wrapper.get('#new-username').setValue('reader');
    await wrapper.get('#new-user-password').setValue('a good password');
    await wrapper.get('form.add').trigger('submit');
    await flushPromises();
    expect(toastTexts(wrapper)).toContain('That username is already taken.');
    expect(wrapper.get('#new-username').element.value).toBe('reader');
  });

  it('changes an access level, disables and deletes accounts', async () => {
    asAdmin();
    const wrapper = await mountView();
    await wrapper.get('select[aria-label="Access level of reader"]').setValue('write');
    await flushPromises();
    expect(usersService.update).toHaveBeenCalledWith('u-read', { role: 'write' });

    const reader = wrapper.findAll('.user')[1];
    await reader.findAll('button').find((button) => button.text() === 'Disable').trigger('click');
    await flushPromises();
    expect(usersService.update).toHaveBeenCalledWith('u-read', { disabled: true });

    await wrapper.get('button[aria-label="Delete account reader"]').trigger('click');
    await flushPromises();
    await cancelButton(wrapper).trigger('click');
    await flushPromises();
    expect(usersService.delete).not.toHaveBeenCalled();
    await wrapper.get('button[aria-label="Delete account reader"]').trigger('click');
    await flushPromises();
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(usersService.delete).toHaveBeenCalledWith('u-read');
  });

  it('shows the server\'s reason when the last administrator is protected, and refreshes the list', async () => {
    settings.login_enabled = true;
    asAdmin();
    usersService.update.mockRejectedValue(refusal('Login is on, so at least one active administrator must remain.'));
    const wrapper = await mountView();
    await wrapper.get('select[aria-label="Access level of boss"]').setValue('read');
    await flushPromises();
    expect(toastTexts(wrapper)).toContain('Login is on, so at least one active administrator must remain.');
    expect(wrapper.get('select[aria-label="Access level of boss"]').element.value).toBe('admin');
  });

  it('reloads the session when you change your own level', async () => {
    asAdmin();
    const wrapper = await mountView();
    await wrapper.get('select[aria-label="Access level of boss"]').setValue('write');
    await flushPromises();
    expect(authService.getSession).toHaveBeenCalled();
  });

  it('resets a password through a prompt, ignoring a cancelled one', async () => {
    asAdmin();
    const wrapper = await mountView();
    const reset = () => wrapper.findAll('.user')[1].findAll('button').find((button) => button.text() === 'Reset password').trigger('click');
    window.prompt.mockReturnValueOnce(null);
    await reset();
    await flushPromises();
    expect(usersService.update).not.toHaveBeenCalled();
    window.prompt.mockReturnValueOnce('a brand new password');
    await reset();
    await flushPromises();
    expect(usersService.update).toHaveBeenCalledWith('u-read', { password: 'a brand new password' });
    expect(toastTexts(wrapper)).toContain('Password for reader changed.');
  });

  it('reports when the settings cannot be loaded', async () => {
    asAdmin();
    usersService.getAll.mockRejectedValue(new Error('offline'));
    const wrapper = await mountView();
    expect(toastTexts(wrapper)).toContain('offline');
  });
});

describe('SettingsView for people without admin rights', () => {
  it('points to My account instead of showing settings', async () => {
    Object.assign(useAuth().state, { loaded: true, access: 'write', login_enabled: true, user: { id: 'u-w', username: 'writer', role: 'write' } });
    const wrapper = await mountView();
    expect(wrapper.text()).toContain('Only administrators can change the settings and accounts.');
    expect(wrapper.text()).not.toContain('Accounts');
    expect(wrapper.find('input[role="switch"]').exists()).toBe(false);
    expect(usersService.getAll).not.toHaveBeenCalled();
  });
});

describe('Google sign-in on the settings page', () => {
  it('shows administrators who has a Google account linked, and unlinks it', async () => {
    users = [ADMIN, { ...READER, google_email: 'reader@gmail.com' }];
    Object.assign(useAuth().state, { loaded: true, access: 'admin', user: { id: ADMIN.id, username: 'boss', role: 'admin' }, oidc: { enabled: true, provider: 'Google', linked_email: null } });
    usersService.unlinkGoogle.mockResolvedValue({});
    const wrapper = await mountView();
    const row = wrapper.findAll('.user')[1];
    expect(row.text()).toContain('Google: reader@gmail.com');
    expect(wrapper.findAll('.user')[0].text()).not.toContain('Google:');
    await row.findAll('button').find((button) => button.text() === 'Unlink Google').trigger('click');
    await flushPromises();
    expect(usersService.unlinkGoogle).toHaveBeenCalledWith('u-read');
    expect(toastTexts(wrapper)).toContain('reader can no longer sign in with Google.');
  });
});
