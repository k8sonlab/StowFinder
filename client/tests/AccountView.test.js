import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import AccountView from '../src/views/AccountView.vue';
import { authService } from '../src/services/api.js';
import { resetAuth, useAuth } from '../src/composables/useAuth.js';
import { resetNotifications } from '../src/composables/useNotifications.js';
import { mountWithHost, toastTexts } from './helpers.js';

const mockRoute = vi.hoisted(() => ({ query: {} }));
vi.mock('vue-router', () => ({ useRoute: () => mockRoute }));
vi.mock('../src/services/api.js', () => ({
  authService: { getSession: vi.fn(), login: vi.fn(), logout: vi.fn(), changePassword: vi.fn(), unlinkGoogle: vi.fn(), updateProfile: vi.fn(), oidcStartUrl: (mode) => `/api/auth/oidc/start?mode=${mode}` },
  setUnauthorizedHandler: vi.fn()
}));

enableAutoUnmount(afterEach);

async function mountView() {
  const wrapper = mountWithHost(AccountView);
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  vi.resetAllMocks();
  resetAuth();
  resetNotifications();
  mockRoute.query = {};
});

describe('AccountView', () => {
  const asWriter = () => Object.assign(useAuth().state, { loaded: true, access: 'write', login_enabled: true, user: { id: 'u-w', username: 'writer', display_name: '', role: 'write' } });

  it('shows who is signed in', async () => {
    asWriter();
    const wrapper = await mountView();
    expect(wrapper.text()).toContain('Signed in as writer (Write)');
  });

  it('changes the password and clears the fields', async () => {
    asWriter();
    authService.changePassword.mockResolvedValue({});
    const wrapper = await mountView();
    await wrapper.get('#current-password').setValue('old password!');
    await wrapper.get('#new-password').setValue('a brand new password');
    await wrapper.findAll('form')[1].trigger('submit');
    await flushPromises();
    expect(authService.changePassword).toHaveBeenCalledWith('old password!', 'a brand new password');
    expect(wrapper.get('#current-password').element.value).toBe('');
    expect(toastTexts(wrapper)).toContain('Password changed.');
  });

  it('keeps what you typed when the current password is wrong', async () => {
    asWriter();
    authService.changePassword.mockRejectedValue({ response: { status: 400, data: { error: 'The current password is wrong.' } } });
    const wrapper = await mountView();
    await wrapper.get('#current-password').setValue('nope nope nope');
    await wrapper.get('#new-password').setValue('a brand new password');
    await wrapper.findAll('form')[1].trigger('submit');
    await flushPromises();
    expect(toastTexts(wrapper)).toContain('The current password is wrong.');
    expect(wrapper.get('#current-password').element.value).toBe('nope nope nope');
  });

  it('signs out', async () => {
    asWriter();
    authService.logout.mockResolvedValue({});
    authService.getSession.mockResolvedValue({ data: { login_enabled: true, anonymous_access: 'write', access: 'none', user: null } });
    const wrapper = await mountView();
    await wrapper.findAll('button').find((button) => button.text() === 'Sign out').trigger('click');
    await flushPromises();
    expect(authService.logout).toHaveBeenCalled();
    expect(useAuth().needsLogin.value).toBe(true);
  });

  it('reports a failed sign-out', async () => {
    asWriter();
    authService.logout.mockRejectedValue(new Error('offline'));
    const wrapper = await mountView();
    await wrapper.findAll('button').find((button) => button.text() === 'Sign out').trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toContain('offline');
  });
});


describe('AccountView name', () => {
  it('saves the name shown for the account and refreshes the session', async () => {
    Object.assign(useAuth().state, { loaded: true, access: 'write', login_enabled: true, user: { id: 'u-w', username: 'writer', display_name: '', role: 'write' } });
    authService.updateProfile.mockResolvedValue({});
    authService.getSession.mockResolvedValue({ data: { login_enabled: true, anonymous_access: 'write', access: 'write', user: { id: 'u-w', username: 'writer', display_name: 'Vassilis', role: 'write' } } });
    const wrapper = await mountView();
    await wrapper.get('#display-name').setValue('Vassilis');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(authService.updateProfile).toHaveBeenCalledWith('Vassilis');
    expect(useAuth().state.user.display_name).toBe('Vassilis');
    expect(wrapper.get('#display-name').element.value).toBe('Vassilis');
    expect(toastTexts(wrapper)).toContain('Name saved.');
  });

  it('shows why the name could not be saved', async () => {
    Object.assign(useAuth().state, { loaded: true, access: 'write', login_enabled: true, user: { id: 'u-w', username: 'writer', display_name: 'Old', role: 'write' } });
    authService.updateProfile.mockRejectedValue({ response: { status: 400, data: { error: 'The name can have at most 100 characters.' } } });
    const wrapper = await mountView();
    expect(wrapper.get('#display-name').element.value).toBe('Old');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(toastTexts(wrapper)).toContain('The name can have at most 100 characters.');
  });

  it('asks visitors to sign in', async () => {
    Object.assign(useAuth().state, { loaded: true, access: 'read' });
    const wrapper = await mountView();
    expect(wrapper.text()).toContain('Sign in to see your account.');
  });
});

describe('Google sign-in on the account page', () => {
  const asWriter = (oidc) => Object.assign(useAuth().state, { loaded: true, access: 'write', login_enabled: true, user: { id: 'u-w', username: 'writer', display_name: '', role: 'write' }, oidc });

  it('says nothing about Google when the server has it switched off', async () => {
    asWriter({ enabled: false, provider: null, linked_email: null });
    const wrapper = await mountView();
    expect(wrapper.find('.google').exists()).toBe(false);
  });

  it('offers to link a Google account and reports the result of coming back', async () => {
    asWriter({ enabled: true, provider: 'Google', linked_email: null });
    mockRoute.query = { oidc_error: 'google_taken' };
    const wrapper = await mountView();
    expect(wrapper.get('a.link').attributes('href')).toBe('/api/auth/oidc/start?mode=link');
    expect(wrapper.get('.notice.bad').text()).toContain('already linked to another account');
  });

  it('shows the linked address and unlinks it', async () => {
    asWriter({ enabled: true, provider: 'Google', linked_email: 'ann@gmail.com' });
    mockRoute.query = { oidc: 'linked' };
    authService.unlinkGoogle.mockResolvedValue({});
    authService.getSession.mockResolvedValue({ data: { login_enabled: true, anonymous_access: 'admin', access: 'write', user: { id: 'u-w', username: 'writer', display_name: '', role: 'write' }, oidc: { enabled: true, provider: 'Google', linked_email: null } } });
    const wrapper = await mountView();
    expect(wrapper.get('.notice.good').text()).toBe('Your account is linked.');
    expect(wrapper.get('.google').text()).toContain('ann@gmail.com');
    await wrapper.findAll('.google button').find((button) => button.text() === 'Unlink').trigger('click');
    await flushPromises();
    expect(authService.unlinkGoogle).toHaveBeenCalled();
    expect(wrapper.find('a.link').exists()).toBe(true);
    expect(toastTexts(wrapper)).toContain('Unlinked.');
  });

  it('calls a link without a known address by the provider\'s name', async () => {
    asWriter({ enabled: true, provider: 'Google', linked_email: '' });
    const wrapper = await mountView();
    expect(wrapper.get('.google').text()).toContain('a Google account');
  });
});
