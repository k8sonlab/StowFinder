// First run: with no accounts, the app offers to create the first administrator
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory } from 'vue-router';
import { h } from 'vue';
import { createAppRouter } from '../src/router.js';
import App from '../src/App.vue';
import FirstAdminModal from '../src/components/FirstAdminModal.vue';
import { authService, categoriesService } from '../src/services/api.js';
import { resetAuth } from '../src/composables/useAuth.js';

vi.mock('../src/services/api.js', () => ({
  categoriesService: { getAll: vi.fn(), getFields: vi.fn().mockResolvedValue({ data: [] }) },
  authService: { getSession: vi.fn(), setup: vi.fn(), login: vi.fn(), logout: vi.fn(), oidcStartUrl: () => '/start' },
  setUnauthorizedHandler: vi.fn()
}));
vi.mock('../src/views/ItemsView.vue', () => ({ default: { name: 'ItemsStub', render: () => h('div', { class: 'items-stub' }) } }));

enableAutoUnmount(afterEach);

const FIRST_RUN = { data: { login_enabled: false, needs_setup: true, anonymous_access: 'admin', access: 'admin', user: null } };
const SIGNED_IN = { data: { login_enabled: true, needs_setup: false, anonymous_access: 'admin', access: 'admin', user: { id: 'u', username: 'owner', role: 'admin' } } };

beforeEach(() => {
  vi.clearAllMocks();
  resetAuth();
  categoriesService.getAll.mockResolvedValue({ data: [] });
});

async function mountApp() {
  const router = createAppRouter(createMemoryHistory());
  router.push('/items');
  await router.isReady();
  const wrapper = mount(App, { global: { plugins: [router] } });
  await flushPromises();
  return wrapper;
}

async function fill(wrapper, { username = 'owner', password = 'correct horse', confirm = password } = {}) {
  await wrapper.get('#first-admin-username').setValue(username);
  await wrapper.get('#first-admin-password').setValue(password);
  await wrapper.get('#first-admin-confirm').setValue(confirm);
}

describe('first-run administrator prompt', () => {
  it('shows a small red NoAdmin badge on first run instead of a banner', async () => {
    authService.getSession.mockResolvedValue(FIRST_RUN);
    const wrapper = await mountApp();
    const badge = wrapper.get('.status-badge.no-admin');
    expect(badge.text()).toBe('NoAdmin');
    expect(badge.attributes('title')).toContain('No accounts exist yet');
    expect(wrapper.find('.setup-banner').exists()).toBe(false);
    expect(wrapper.find('form').exists()).toBe(false);
    await badge.trigger('click');
    expect(wrapper.find('#first-admin-username').exists()).toBe(true);
  });

  it('does not show the banner once accounts exist', async () => {
    authService.getSession.mockResolvedValue(SIGNED_IN);
    const wrapper = await mountApp();
    expect(wrapper.find('.status-badge.no-admin').exists()).toBe(false);
  });

  it('creates the administrator from the dialog and reloads the session', async () => {
    authService.getSession.mockResolvedValueOnce(FIRST_RUN).mockResolvedValue(SIGNED_IN);
    authService.setup.mockResolvedValue({ data: {} });
    const wrapper = await mountApp();
    await wrapper.get('.status-badge.no-admin').trigger('click');
    expect(wrapper.findComponent(FirstAdminModal).exists()).toBe(true);
    await fill(wrapper, { username: ' owner ' });
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(authService.setup).toHaveBeenCalledWith('owner', 'correct horse');
    expect(wrapper.findComponent(FirstAdminModal).exists()).toBe(false);
    expect(wrapper.find('.status-badge.no-admin').exists()).toBe(false);
  });
});

describe('FirstAdminModal', () => {
  const mountModal = () => mount(FirstAdminModal, { global: { stubs: { ModalShell: { template: '<div><slot /></div>' } } } });

  it('refuses mismatched passwords without calling the server', async () => {
    const wrapper = mountModal();
    await fill(wrapper, { confirm: 'something else' });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.get('[role="alert"]').text()).toContain('do not match');
    expect(authService.setup).not.toHaveBeenCalled();
  });

  it('shows the server message when setup fails', async () => {
    authService.setup.mockRejectedValue({ response: { data: { error: 'Setup is already done.' } } });
    const wrapper = mountModal();
    await fill(wrapper);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe('Setup is already done.');
    expect(wrapper.emitted('created')).toBeUndefined();
  });

  it('can be closed with "Not now"', async () => {
    const wrapper = mountModal();
    await wrapper.get('.btn-secondary').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
  });
});
