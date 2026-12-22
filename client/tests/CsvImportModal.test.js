import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import CsvImportModal from '../src/components/CsvImportModal.vue';
import ItemsView from '../src/views/ItemsView.vue';
import { categoriesService, entriesService, locationsService } from '../src/services/api.js';
import { resetNotifications } from '../src/composables/useNotifications.js';
import { NAME_FIELD, entry, mountWithHost, toastTexts } from './helpers.js';

vi.mock('../src/services/api.js', () => ({
  entriesService: { getAll: vi.fn() },
  categoriesService: { getAll: vi.fn(), getFields: vi.fn(), importPreview: vi.fn(), importCsv: vi.fn() },
  locationsService: { getBoxes: vi.fn() },
  enumsService: { getValues: vi.fn() }
}));

enableAutoUnmount(afterEach);

const MAKER = { id: 'f-maker', key: 'maker', label: 'Maker', type: 'dropdown', options: [{ value: 'Duracell' }] };
const fields = [NAME_FIELD, MAKER];
const category = { id: 'c1', name: 'Batteries' };
const boxes = [{ id: 'box-1', storage_id: 'S1-B01', box_name: 'Box' }];

const row = (number, extra = {}) => ({ row: number, errors: [], values: { name: 'AA' }, quantity: 1, notes: '', container_id: null, ...extra });
const previewData = (extra = {}) => ({
  headers: ['Name', 'Maker', 'Colour'],
  mapping: [{ to: 'field', key: 'name' }, { to: 'field', key: 'maker' }, { to: 'ignore' }],
  rows: [row(2), row(3)],
  new_options: [],
  valid: 2,
  invalid: 0,
  ...extra
});

function mountModal(props = {}) {
  return mountWithHost(CsvImportModal, { category, fields, boxes, ...props });
}

async function pickFile(wrapper, text = 'Name,Maker,Colour\nAA,Duracell,red\nAAA,Duracell,blue\n') {
  const input = wrapper.get('input[type="file"]');
  const file = new File([text], 'batteries.csv', { type: 'text/csv' });
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true });
  await input.trigger('change');
  await vi.waitFor(() => expect(categoriesService.importPreview).toHaveBeenCalled());
  await flushPromises();
}

const importButton = (wrapper) => wrapper.get('.save-button');

beforeEach(() => {
  vi.clearAllMocks();
  resetNotifications();
  categoriesService.importPreview.mockResolvedValue({ data: previewData() });
  categoriesService.importCsv.mockResolvedValue({ data: { created: 2, skipped: 0 } });
});

describe('CsvImportModal', () => {
  it('checks a chosen file, shows the preview and imports it', async () => {
    const wrapper = mountModal();
    expect(importButton(wrapper).attributes('disabled')).toBeDefined();
    await pickFile(wrapper);

    expect(categoriesService.importPreview).toHaveBeenCalledWith('c1', { csv: expect.stringContaining('AAA,Duracell'), mapping: undefined });
    expect(wrapper.text()).toContain('2 rows: 2 ready, 0 with errors.');
    expect(wrapper.text()).toContain('First rows');
    expect(importButton(wrapper).text()).toBe('Import 2 items');

    await importButton(wrapper).trigger('click');
    await flushPromises();
    expect(categoriesService.importCsv).toHaveBeenCalledWith('c1', expect.objectContaining({ on_error: 'stop', mapping: previewData().mapping }));
    expect(toastTexts(wrapper)).toContain('2 items imported.');
    expect(wrapper.findComponent(CsvImportModal).emitted('imported')).toHaveLength(1);
    expect(wrapper.findComponent(CsvImportModal).emitted('close')).toHaveLength(1);
  });

  it('checks the file again when a column or the container changes', async () => {
    const wrapper = mountModal();
    await pickFile(wrapper);
    categoriesService.importPreview.mockClear();

    await wrapper.get('select[aria-label="Target for Colour"]').setValue('notes');
    await flushPromises();
    expect(categoriesService.importPreview.mock.calls[0][1].mapping[2]).toEqual({ to: 'notes' });

    await wrapper.get('select[aria-label="Container for the whole file"]').setValue('box-1');
    await flushPromises();
    expect(categoriesService.importPreview.mock.calls[1][1].container_id).toBe('box-1');
  });

  it('asks what to do with new dropdown values and sends the choice', async () => {
    categoriesService.importPreview.mockResolvedValue({
      data: previewData({ new_options: [{ key: 'maker', value: 'Varta', rows: [3] }], rows: [row(2), row(3)] })
    });
    const wrapper = mountModal();
    await pickFile(wrapper);
    expect(wrapper.text()).toContain('Maker: Varta (rows 3)');
    expect(importButton(wrapper).attributes('disabled')).toBeDefined();

    await wrapper.get('input[value="skip"]').setValue();
    expect(importButton(wrapper).text()).toBe('Import 1 item');
    await wrapper.get('input[value="add"]').setValue();
    expect(importButton(wrapper).text()).toBe('Import 2 items');
    await importButton(wrapper).trigger('click');
    await flushPromises();
    expect(categoriesService.importCsv.mock.calls[0][1].on_new_option).toBe('add');
  });

  it('lists bad rows and only imports once they are skipped', async () => {
    const bad = row(3, { errors: ['Size must be a whole number'] });
    categoriesService.importPreview.mockResolvedValue({ data: previewData({ rows: [row(2), bad], valid: 1, invalid: 1 }) });
    categoriesService.importCsv.mockResolvedValue({ data: { created: 1, skipped: 1 } });
    const wrapper = mountModal();
    await pickFile(wrapper);
    expect(wrapper.text()).toContain('Row 3: Size must be a whole number');
    expect(importButton(wrapper).attributes('disabled')).toBeDefined();

    await wrapper.get('input[type="checkbox"]').setValue(true);
    expect(importButton(wrapper).text()).toBe('Import 1 item');
    await importButton(wrapper).trigger('click');
    await flushPromises();
    expect(categoriesService.importCsv.mock.calls[0][1].on_error).toBe('skip');
    expect(toastTexts(wrapper)).toContain('1 item imported, 1 skipped.');
  });

  it('shows the server error and keeps the dialog open when a file is refused or the import fails', async () => {
    categoriesService.importPreview.mockRejectedValue({ response: { data: { error: 'The file needs a header row' } } });
    const wrapper = mountModal();
    await pickFile(wrapper, 'x');
    expect(wrapper.get('[role="alert"]').text()).toContain('The file needs a header row');

    categoriesService.importPreview.mockClear();
    categoriesService.importPreview.mockResolvedValue({ data: previewData() });
    categoriesService.importCsv.mockRejectedValue({ response: { data: { error: 'Container not found' } } });
    await pickFile(wrapper);
    await importButton(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('Container not found');
    expect(wrapper.findComponent(CsvImportModal).emitted('close')).toBeUndefined();
  });

  it('downloads a template and closes on Cancel', async () => {
    const created = vi.fn(() => 'blob:template');
    const revoked = vi.fn();
    URL.createObjectURL = created;
    URL.revokeObjectURL = revoked;
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const wrapper = mountModal();
    await wrapper.findAll('button').find((button) => button.text() === 'Download template').trigger('click');
    expect(created).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    expect(revoked).toHaveBeenCalledWith('blob:template');
    await wrapper.findAll('button').find((button) => button.text() === 'Cancel').trigger('click');
    expect(wrapper.findComponent(CsvImportModal).emitted('close')).toHaveLength(1);
  });
});

describe('Import CSV in the items screen', () => {
  beforeEach(() => {
    entriesService.getAll.mockResolvedValue({ data: [entry('e1', 'AA')] });
    categoriesService.getAll.mockResolvedValue({ data: [category] });
    categoriesService.getFields.mockResolvedValue({ data: fields });
    locationsService.getBoxes.mockResolvedValue({ data: boxes });
  });

  it('opens for the chosen category and reloads the items after an import', async () => {
    const wrapper = mountWithHost(ItemsView, { selectedCategory: 'c1' });
    await flushPromises();
    const button = wrapper.findAll('button').find((candidate) => candidate.text() === 'Import CSV');
    await button.trigger('click');
    expect(wrapper.text()).toContain('Import CSV into Batteries');
    entriesService.getAll.mockClear();
    wrapper.findComponent(CsvImportModal).vm.$emit('imported');
    await flushPromises();
    expect(entriesService.getAll).toHaveBeenCalled();
  });

  it('is not offered without a category', async () => {
    const wrapper = mountWithHost(ItemsView, { selectedCategory: '' });
    await flushPromises();
    expect(wrapper.findAll('button').some((candidate) => candidate.text() === 'Import CSV')).toBe(false);
  });
});
