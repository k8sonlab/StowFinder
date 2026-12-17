import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick } from 'vue';
import { useOnline } from '../src/composables/useOnline.js';

describe('useOnline', () => {
  afterEach(() => vi.restoreAllMocks());

  it('follows the browser going offline and back online', async () => {
    const Probe = defineComponent({ setup() { const online = useOnline(); return () => h('p', online.value ? 'on' : 'off'); } });
    const wrapper = mount(Probe);
    expect(wrapper.text()).toBe('on');
    window.dispatchEvent(new Event('offline'));
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    window.dispatchEvent(new Event('offline'));
    await nextTick();
    expect(wrapper.text()).toBe('off');
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    window.dispatchEvent(new Event('online'));
    await nextTick();
    expect(wrapper.text()).toBe('on');
    wrapper.unmount();
  });
});

describe('install prompt', () => {
  it('offers install only after Chrome says the app can be installed, and opens its dialog once', async () => {
    vi.resetModules();
    const { initInstallPrompt, useInstallPrompt } = await import('../src/composables/useInstallPrompt.js');
    initInstallPrompt();
    const { canInstall, promptInstall } = useInstallPrompt();
    expect(canInstall.value).toBe(false);

    const prompt = vi.fn().mockResolvedValue(undefined);
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice: Promise.resolve({ outcome: 'accepted' }) });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(canInstall.value).toBe(true);

    expect(await promptInstall()).toBe(true);
    expect(prompt).toHaveBeenCalledOnce();
    expect(canInstall.value).toBe(false);
    expect(await promptInstall()).toBe(false);
  });

  it('hides the button once the app has been installed', async () => {
    vi.resetModules();
    const { initInstallPrompt, useInstallPrompt } = await import('../src/composables/useInstallPrompt.js');
    initInstallPrompt();
    const { canInstall } = useInstallPrompt();
    window.dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: vi.fn(), userChoice: Promise.resolve({ outcome: 'dismissed' }) }));
    expect(canInstall.value).toBe(true);
    window.dispatchEvent(new Event('appinstalled'));
    expect(canInstall.value).toBe(false);
  });
});
