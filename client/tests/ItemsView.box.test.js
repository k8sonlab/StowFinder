import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, reactive } from 'vue';
import { routeLocationKey } from 'vue-router';
import ItemsView from '../src/views/ItemsView.vue';
import NotificationHost from '../src/components/NotificationHost.vue';
import { itemsService, categoriesService, locationsService, enumsService } from '../src/services/api.js';
import { resetNotifications } from '../src/composables/useNotifications.js';
import { toastTexts } from './helpers.js';
import { BOXES, CATEGORIES } from './formScenarios.js';

vi.mock('../src/services/api.js', () => ({
  itemsService: { getAll: vi.fn(), update: vi.fn(), create: vi.fn(), delete: vi.fn(), updateQuantity: vi.fn() },
  categoriesService: { getAll: vi.fn() },
  locationsService: { getBoxes: vi.fn() },
  enumsService: { getValues: vi.fn(), createValue: vi.fn() }
}));

enableAutoUnmount(afterEach);

const mountView = async (query = {}) => {
  const route = reactive({ query });
  const wrapper = mount(defineComponent({ render: () => h('div', [h(ItemsView), h(NotificationHost)]) }), {
    attachTo: document.body,
    global: { provide: { [routeLocationKey]: route } }
  });
  await flushPromises();
  return { wrapper, route };
};
const button = (wrapper, label) => wrapper.findAll('button').find((candidate) => candidate.text().includes(label));

// A stand-in for the browser's NDEFReader
let reader;
const stubNfc = ({ read, fail } = {}) => {
  vi.stubGlobal('NDEFReader', class {
    constructor() { reader = this; }
    scan({ signal }) {
      if (fail) return Promise.reject(fail);
      if (read) queueMicrotask(() => this.onreading({ message: { records: [{ recordType: 'url', encoding: 'utf-8', data: new TextEncoder().encode(read) }] } }));
      return new Promise(() => signal?.addEventListener('abort', () => {}));
    }
    write(message) { reader.written = message; return Promise.resolve(); }
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  resetNotifications();
  itemsService.getAll.mockResolvedValue({ data: [] });
  itemsService.create.mockResolvedValue({ data: {} });
  categoriesService.getAll.mockResolvedValue({ data: CATEGORIES });
  locationsService.getBoxes.mockResolvedValue({ data: BOXES });
  enumsService.getValues.mockResolvedValue({ data: [] });
});
afterEach(() => vi.unstubAllGlobals());

describe('choosing the box to add to', () => {
  it('starts Add Item and Add Multiple in the box picked at the top', async () => {
    const { wrapper } = await mountView();
    await wrapper.get('select[aria-label="Box to add items to"]').setValue('box-1');
    await button(wrapper, '+ Add Item').trigger('click');
    expect(wrapper.findAll('.modal-form select').find((select) => select.text().includes('-- Select Storage Box --')).element.value).toBe('box-1');
    await wrapper.get('.modal-actions .btn-secondary').trigger('click');

    await button(wrapper, '+ Add Multiple').trigger('click');
    expect(wrapper.get('select[aria-label="Shared Storage Box"]').element.value).toBe('box-1');
  });

  it('selects the box named in a sticker link', async () => {
    const { wrapper } = await mountView({ addBox: 's1-b01' });
    expect(wrapper.get('select[aria-label="Box to add items to"]').element.value).toBe('box-1');
  });

  it('reacts to a sticker link opened while the list is showing', async () => {
    const { wrapper, route } = await mountView();
    route.query = { addBox: 'S1-B01' };
    await flushPromises();
    expect(wrapper.get('select[aria-label="Box to add items to"]').element.value).toBe('box-1');
  });

  it('says so when the sticker names an unknown box', async () => {
    const { wrapper } = await mountView({ addBox: 'S9-B9' });
    expect(toastTexts(wrapper)).toContain('Box S9-B9 was not found.');
  });

  it('hides the NFC buttons where Web NFC is missing', async () => {
    const { wrapper } = await mountView();
    expect(button(wrapper, 'Scan box sticker')).toBeUndefined();
  });
});

describe('with Web NFC', () => {
  it('scans a sticker to pick the box', async () => {
    stubNfc({ read: 'https://inv.example/#/items?addBox=S1-B01' });
    const { wrapper } = await mountView();
    await button(wrapper, 'Scan box sticker').trigger('click');
    await flushPromises();
    expect(wrapper.get('select[aria-label="Box to add items to"]').element.value).toBe('box-1');
    expect(toastTexts(wrapper)).toContain('Box S1-B01 selected.');
  });

  it('refuses a sticker for another box', async () => {
    stubNfc({ read: 'S7-B7' });
    const { wrapper } = await mountView();
    await button(wrapper, 'Scan box sticker').trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toContain('That sticker is not for a box in this inventory.');
  });

  it('reports a scan that fails, but not one the person cancelled', async () => {
    stubNfc({ fail: new Error('NFC is switched off') });
    const { wrapper } = await mountView();
    await button(wrapper, 'Scan box sticker').trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toContain('NFC is switched off');

    stubNfc({ fail: Object.assign(new Error('x'), { name: 'AbortError' }) });
    await button(wrapper, 'Scan box sticker').trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper).filter((text) => text !== 'Hold your phone to the box sticker.')).toEqual(['NFC is switched off']);
  });

  it('cancels a scan in progress', async () => {
    stubNfc();
    const { wrapper } = await mountView();
    await button(wrapper, 'Scan box sticker').trigger('click');
    expect(button(wrapper, 'Scan box sticker').attributes('disabled')).toBeDefined();
    await button(wrapper, 'Cancel').trigger('click');
    await flushPromises();
    expect(button(wrapper, 'Cancel')).toBeUndefined();
  });

  it('writes a sticker for the chosen box', async () => {
    stubNfc();
    const { wrapper } = await mountView();
    expect(button(wrapper, 'Write sticker').attributes('disabled')).toBeDefined();
    await wrapper.get('select[aria-label="Box to add items to"]').setValue('box-1');
    await button(wrapper, 'Write sticker').trigger('click');
    await flushPromises();
    expect(reader.written.records[0].recordType).toBe('url');
    expect(reader.written.records[0].data).toContain('#/items?addBox=S1-B01');
    expect(toastTexts(wrapper)).toContain('Sticker written for box S1-B01.');
  });
});
