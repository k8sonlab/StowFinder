import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory } from 'vue-router';
import { prereleaseChannel } from '../src/utils/version.js';

describe('prereleaseChannel', () => {
  it('names the channel of a pre-release and nothing for a stable build', () => {
    expect(prereleaseChannel('2.0.0-beta.3')).toBe('beta');
    expect(prereleaseChannel('v2.0.0-RC.1')).toBe('rc');
    for (const value of ['2.0.0', '1.0.6', 'dev', '', null, undefined]) expect(prereleaseChannel(value)).toBe('');
  });
});

describe('pre-release banner', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function mountWith(version) {
    vi.resetModules();
    vi.stubEnv('VITE_APP_VERSION', version);
    vi.doMock('../src/services/api.js', () => ({
      categoriesService: { getAll: vi.fn().mockResolvedValue({ data: [] }), getFields: vi.fn().mockResolvedValue({ data: [] }) },
      authService: { getSession: vi.fn().mockResolvedValue({ data: { login_enabled: false, anonymous_access: 'admin', access: 'admin', user: null } }), oidcStartUrl: () => '/start' },
      setUnauthorizedHandler: vi.fn()
    }));
    const { createAppRouter } = await import('../src/router.js');
    const { default: App } = await import('../src/App.vue');
    const router = createAppRouter(createMemoryHistory());
    router.push('/items');
    await router.isReady();
    const wrapper = mount(App, { global: { plugins: [router] }, attachTo: undefined });
    await flushPromises();
    return wrapper;
  }

  it('shows BETA with the version on a beta build', async () => {
    const wrapper = await mountWith('2.0.0-beta.3');
    expect(wrapper.get('.prerelease-banner').text()).toContain('BETA · v2.0.0-beta.3');
    wrapper.unmount();
  });

  it('shows nothing on a stable build', async () => {
    const wrapper = await mountWith('2.0.0');
    expect(wrapper.find('.prerelease-banner').exists()).toBe(false);
    wrapper.unmount();
  });
});
