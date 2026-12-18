import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory } from 'vue-router';
import { createAppRouter } from '../src/router.js';
import LoginView from '../src/views/LoginView.vue';
import { authService } from '../src/services/api.js';
import { resetAuth, useAuth } from '../src/composables/useAuth.js';

vi.mock('../src/services/api.js', () => ({
  authService: { getSession: vi.fn(), login: vi.fn(), logout: vi.fn(), oidcStartUrl: (mode) => `/api/auth/oidc/start?mode=${mode}` },
  setUnauthorizedHandler: vi.fn()
}));

enableAutoUnmount(afterEach);

const SESSION = { data: { login_enabled: true, anonymous_access: 'write', access: 'write', user: { id: 'u1', username: 'ann', role: 'write' } } };

async function mountAt(path = '/login') {
  const router = createAppRouter(createMemoryHistory());
  router.push(path);
  await router.isReady();
  const wrapper = mount(LoginView, { global: { plugins: [router] } });
  return { wrapper, router };
}

const fill = async (wrapper, username, password) => {
  await wrapper.get('#login-username').setValue(username);
  await wrapper.get('#login-password').setValue(password);
  await wrapper.get('form').trigger('submit');
  await flushPromises();
};

beforeEach(() => {
  vi.resetAllMocks();
  resetAuth();
});

describe('LoginView', () => {
  it('signs in with the trimmed username, then leaves the sign-in page', async () => {
    authService.login.mockResolvedValue({});
    authService.getSession.mockResolvedValue(SESSION);
    const { wrapper, router } = await mountAt('/login');
    await fill(wrapper, '  ann ', 'a good password');
    expect(authService.login).toHaveBeenCalledWith('ann', 'a good password');
    expect(router.currentRoute.value.path).toBe('/items');
    expect(wrapper.get('#login-password').element.value).toBe('');
    expect(useAuth().state.user.username).toBe('ann');
  });

  it('shows the server\'s reason when the sign-in fails and lets you try again', async () => {
    authService.login.mockRejectedValueOnce({ response: { status: 401, data: { error: 'Wrong username or password.' } } });
    const { wrapper, router } = await mountAt('/login');
    await fill(wrapper, 'ann', 'wrong');
    expect(wrapper.get('[role="alert"]').text()).toBe('Wrong username or password.');
    expect(router.currentRoute.value.path).toBe('/login');
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined();

    authService.login.mockResolvedValue({});
    authService.getSession.mockResolvedValue(SESSION);
    await fill(wrapper, 'ann', 'right password');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it('stays where it is when it is only the gate in front of the app', async () => {
    authService.login.mockResolvedValue({});
    authService.getSession.mockResolvedValue(SESSION);
    const { wrapper, router } = await mountAt('/photos');
    await fill(wrapper, 'ann', 'a good password');
    expect(router.currentRoute.value.path).toBe('/photos');
  });

  it('explains itself differently when nobody has to sign in', async () => {
    const { wrapper } = await mountAt('/login');
    expect(wrapper.text()).toContain('Anyone can use this inventory without an account');
    useAuth().state.login_enabled = true;
    await flushPromises();
    expect(wrapper.text()).toContain('Enter your account');
  });

  it('offers Google when the server has it set up', async () => {
    const { wrapper } = await mountAt('/login');
    expect(wrapper.find('.btn-google').exists()).toBe(false);
    Object.assign(useAuth().state.oidc, { enabled: true, provider: 'Google' });
    await flushPromises();
    const button = wrapper.get('.btn-google');
    expect(button.text()).toBe('Sign in with Google');
    expect(button.attributes('href')).toBe('/api/auth/oidc/start?mode=login');
  });

  it('explains what went wrong when Google sends the person back with a problem', async () => {
    const { wrapper } = await mountAt('/login?error=google_not_linked');
    expect(wrapper.get('[role="alert"]').text()).toContain('not linked to an account here');
    const other = await mountAt('/login?error=something-new');
    expect(other.wrapper.get('[role="alert"]').text()).toContain('did not work');
    const none = await mountAt('/login');
    expect(none.wrapper.find('[role="alert"]').exists()).toBe(false);
  });
});
