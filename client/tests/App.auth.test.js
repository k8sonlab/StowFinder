import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory } from 'vue-router';
import { h } from 'vue';
import { createAppRouter } from '../src/router.js';
import App from '../src/App.vue';
import { authService, categoriesService } from '../src/services/api.js';
import { markSignedOut, resetAuth } from '../src/composables/useAuth.js';

vi.mock('../src/services/api.js', () => ({
  categoriesService: { getAll: vi.fn(), getFields: vi.fn().mockResolvedValue({ data: [] }) },
  authService: { getSession: vi.fn(), login: vi.fn(), logout: vi.fn(), oidcStartUrl: () => '/start' },
  setUnauthorizedHandler: vi.fn()
}));
vi.mock('../src/views/ItemsView.vue', () => ({ default: { name: 'ItemsStub', render: () => h('div', { class: 'items-stub' }) } }));
vi.mock('../src/views/SettingsView.vue', () => ({ default: { name: 'SettingsStub', render: () => h('div', { class: 'settings-stub' }) } }));

// The link text without its leading emoji
const linkName = (link) => link.text().replace(link.get('.emoji').text(), '');

enableAutoUnmount(afterEach);

const session = (overrides) => ({ data: { login_enabled: false, anonymous_access: 'admin', access: 'admin', user: null, ...overrides } });
const SIGNED_OUT = session({ login_enabled: true, access: 'none' });
const WRITER = session({ login_enabled: true, access: 'write', user: { id: 'u', username: 'ann', role: 'write' } });

async function mountApp(path = '/items') {
  const router = createAppRouter(createMemoryHistory());
  router.push(path);
  await router.isReady();
  const wrapper = mount(App, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, router };
}

const openUserMenu = async (wrapper) => {
  await wrapper.get('.user-toggle').trigger('click');
  return wrapper.findAll('.user-panel .user-link').map((link) => link.text());
};
const menuLinks = async (wrapper) => {
  await wrapper.get('.settings-toggle').trigger('click');
  return wrapper.findAll('.settings-panel .settings-link').map((link) => link.text());
};

beforeEach(() => {
  vi.resetAllMocks();
  resetAuth();
  categoriesService.getAll.mockResolvedValue({ data: [{ id: 'c1', name: 'Screws' }] });
});

describe('App with login', () => {
  it('shows only the sign-in form while login is required, and loads nothing else', async () => {
    authService.getSession.mockResolvedValue(SIGNED_OUT);
    const { wrapper } = await mountApp('/items');
    expect(wrapper.find('.login-card').exists()).toBe(true);
    expect(wrapper.find('nav').exists()).toBe(false);
    expect(wrapper.find('.items-stub').exists()).toBe(false);
    expect(categoriesService.getAll).not.toHaveBeenCalled();
  });

  it('keeps the credit visible on the sign-in screen, which has no sidebar', async () => {
    authService.getSession.mockResolvedValue(SIGNED_OUT);
    const { wrapper } = await mountApp('/items');
    expect(wrapper.find('.sidebar').exists()).toBe(false);
    expect(wrapper.get('footer.app-footer').text()).toMatch(/^StowFinder · © K8s OnLab · AGPL-3.0/);
  });

  it('opens the app, with the categories, right after signing in', async () => {
    authService.getSession.mockResolvedValueOnce(SIGNED_OUT).mockResolvedValue(WRITER);
    authService.login.mockResolvedValue({});
    const { wrapper } = await mountApp('/items');
    await wrapper.get('#login-username').setValue('ann');
    await wrapper.get('#login-password').setValue('a good password');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('.login-card').exists()).toBe(false);
    expect(wrapper.find('.items-stub').exists()).toBe(true);
    expect(categoriesService.getAll).toHaveBeenCalledTimes(1);
    expect(wrapper.findAll('nav a').map(linkName)).toEqual(['All', 'Screws']);
  });

  it('falls back to the sign-in form when the server ends the session', async () => {
    authService.getSession.mockResolvedValue(WRITER);
    const { wrapper } = await mountApp('/items');
    expect(wrapper.find('.items-stub').exists()).toBe(true);
    markSignedOut();
    await flushPromises();
    expect(wrapper.find('.login-card').exists()).toBe(true);
  });

  it('works as before when login is off, and the circle says visitors are admins', async () => {
    authService.getSession.mockResolvedValue(session());
    const { wrapper } = await mountApp('/items');
    expect(wrapper.find('.items-stub').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('read-only');
    expect(await openUserMenu(wrapper)).toEqual(['Settings', 'Sign in']);
    expect(wrapper.get('.user-panel').text()).toContain('Not signed in');
    expect(wrapper.get('.user-panel').text()).toContain('Visitors have admin access');
  });

  it('shows the StowFinder name and logo in the header', async () => {
    authService.getSession.mockResolvedValue(session({}));
    const { wrapper } = await mountApp();
    expect(wrapper.get('header h1').text()).toBe('StowFinder');
    expect(wrapper.find('header h1 svg.brand-logo').exists()).toBe(true);
  });

  it('shows the version and the credit together under the category menu', async () => {
    authService.getSession.mockResolvedValue(session({}));
    const { wrapper } = await mountApp();
    const about = wrapper.get('.sidebar .sidebar-about');
    expect(about.get('.app-version').text()).toMatch(/^(dev|v\d+\.\d+\.\d+)/);
    expect(about.get('.app-credit').text()).toBe('StowFinder · © K8s OnLab');
    expect(about.get('a.app-license').text()).toBe('AGPL-3.0');
    expect(about.get('a.app-license').attributes('href')).toBe('https://github.com/k8sonlab/StowFinder');
    expect(wrapper.find('footer.app-footer').exists()).toBe(false);
    await wrapper.get('.settings-toggle').trigger('click');
    expect(wrapper.get('.settings-panel').text()).not.toContain('StowFinder');
  });

  it('marks the version and credit as open only while the category menu is open (CSS hides them on phones otherwise)', async () => {
    authService.getSession.mockResolvedValue(session({}));
    const { wrapper } = await mountApp();
    expect(wrapper.get('.sidebar-about').classes()).not.toContain('open');
    await wrapper.get('.sidebar-toggle').trigger('click');
    expect(wrapper.get('.sidebar-about').classes()).toContain('open');
  });

  it('tells a read-only visitor, and offers to sign in', async () => {
    authService.getSession.mockResolvedValue(session({ access: 'read' }));
    const { wrapper } = await mountApp('/items');
    expect(wrapper.get('.status-badge.read-only').text()).toBe('RO');
    expect(wrapper.get('.status-badge.read-only').attributes('title')).toContain('read-only access');
    expect(wrapper.find('.offline-banner').exists()).toBe(false);
    expect(await openUserMenu(wrapper)).toEqual(['Sign in']);
    expect(wrapper.get('.user-panel').text()).toContain('Visitors have read access');
  });

  it('shows who is signed in with their level, in a circle with their initial', async () => {
    authService.getSession.mockResolvedValue(WRITER);
    const { wrapper } = await mountApp('/items');
    expect(wrapper.find('.status-badge').exists()).toBe(false);
    expect(wrapper.get('.user-toggle .initial').text()).toBe('A');
    expect(wrapper.get('.user-toggle').attributes('aria-label')).toBe('Account of ann');
    expect(await openUserMenu(wrapper)).toEqual(['My account', 'Sign out']);
    expect(wrapper.get('.user-panel').text()).toContain('ann');
    expect(wrapper.get('.user-panel').text()).toContain('Write access');
    expect(await menuLinks(wrapper)).not.toContain('Sign out');
  });

  it('shows administrators the settings and accounts page', async () => {
    authService.getSession.mockResolvedValue(session({ login_enabled: true, access: 'admin', user: { id: 'b', username: 'boss', role: 'admin' } }));
    const { wrapper } = await mountApp('/items');
    expect(await openUserMenu(wrapper)).toEqual(['My account', 'Settings', 'Sign out']);
  });

  it('signs out from the circle and shows the sign-in form', async () => {
    authService.getSession.mockResolvedValueOnce(WRITER).mockResolvedValue(SIGNED_OUT);
    authService.logout.mockResolvedValue({});
    const { wrapper } = await mountApp('/items');
    await openUserMenu(wrapper);
    await wrapper.findAll('.user-panel .user-link').find((link) => link.text() === 'Sign out').trigger('click');
    await flushPromises();
    expect(authService.logout).toHaveBeenCalled();
    expect(wrapper.find('.login-card').exists()).toBe(true);
    expect(wrapper.find('.user-toggle').exists()).toBe(false);
  });

  it('keeps the menu open and says so when signing out fails', async () => {
    authService.getSession.mockResolvedValue(WRITER);
    authService.logout.mockRejectedValue(new Error('offline'));
    const { wrapper } = await mountApp('/items');
    await openUserMenu(wrapper);
    await wrapper.findAll('.user-panel .user-link').find((link) => link.text() === 'Sign out').trigger('click');
    await flushPromises();
    expect(wrapper.find('.user-panel').exists()).toBe(true);
  });

  it('closes on Escape, on an outside click and after choosing a page', async () => {
    authService.getSession.mockResolvedValue(WRITER);
    const { wrapper } = await mountApp('/items');
    await openUserMenu(wrapper);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flushPromises();
    expect(wrapper.find('.user-panel').exists()).toBe(false);
    await openUserMenu(wrapper);
    document.body.click();
    await flushPromises();
    expect(wrapper.find('.user-panel').exists()).toBe(false);
    await openUserMenu(wrapper);
    await wrapper.get('.user-panel .user-link').trigger('click');
    await flushPromises();
    expect(wrapper.find('.user-panel').exists()).toBe(false);
  });

  it('marks the circle for the account pages, and the cog for the management pages', async () => {
    authService.getSession.mockResolvedValue(session());
    const { wrapper, router } = await mountApp('/settings');
    expect(wrapper.get('.user-toggle').classes()).toContain('active');
    expect(wrapper.get('.settings-toggle').classes()).not.toContain('active');
    expect(wrapper.find('.settings-stub').exists()).toBe(true);
    await router.push('/locations');
    await flushPromises();
    expect(wrapper.get('.settings-toggle').classes()).toContain('active');
    expect(wrapper.get('.user-toggle').classes()).not.toContain('active');
  });

  it('shows the backup page link to administrators only', async () => {
    authService.getSession.mockResolvedValue(session());
    const admin = await mountApp('/items');
    expect(await menuLinks(admin.wrapper)).toContain('Backup & restore');
    // The admin group sits below a divider, under its own heading
    const panel = admin.wrapper.get('.settings-panel');
    expect(panel.find('hr.admin-divider').exists()).toBe(true);
    expect(panel.text()).toContain('Admin');
    expect(panel.get('hr.admin-divider ~ .settings-link').text()).toBe('Backup & restore');

    resetAuth();
    authService.getSession.mockResolvedValue(WRITER);
    const writer = await mountApp('/items');
    const links = await menuLinks(writer.wrapper);
    expect(links).not.toContain('Backup & restore');
    expect(links).toContain('Categories');
    // Without admin items there is no divider and no Admin heading
    expect(writer.wrapper.find('hr.admin-divider').exists()).toBe(false);
    expect(writer.wrapper.get('.settings-panel').text()).not.toContain('Admin');
  });

  it('shows the display name in the user menu, with the login name below it', async () => {
    authService.getSession.mockResolvedValue(session({ login_enabled: true, access: 'write', user: { id: 'a', username: 'ann', display_name: 'Anna', role: 'write' } }));
    const { wrapper } = await mountApp('/items');
    expect(wrapper.get('.user-toggle .initial').text()).toBe('A');
    expect(wrapper.get('.user-toggle').attributes('aria-label')).toBe('Account of Anna');
    await openUserMenu(wrapper);
    expect(wrapper.get('.user-name').text()).toBe('Anna');
    expect(wrapper.get('.user-level').text()).toContain('ann · Write access');
  });
});
