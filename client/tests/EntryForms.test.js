import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import FieldInput from '../src/components/FieldInput.vue';
import EntryFormModal from '../src/components/EntryFormModal.vue';
import BulkEntryFormModal from '../src/components/BulkEntryFormModal.vue';
import { categoriesService, entriesService, fieldsService } from '../src/services/api.js';
import { resetNotifications } from '../src/composables/useNotifications.js';
import { mountWithHost, toastTexts } from './helpers.js';

vi.mock('../src/services/api.js', () => ({
  entriesService: { create: vi.fn(), update: vi.fn() },
  categoriesService: { getFields: vi.fn() },
  fieldsService: { addOption: vi.fn() }
}));

enableAutoUnmount(afterEach);

const field = (key, type, extra = {}) => ({ id: `f-${key}`, category_id: 'c1', key, label: key[0].toUpperCase() + key.slice(1), type, is_important: false, options: [], ...extra });
const FIELDS = [
  field('company', 'dropdown', { is_important: true, options: [{ value: 'Duracell' }, { value: 'Varta' }] }),
  field('model', 'text'), field('mah', 'integer'), field('voltage', 'decimal'), field('rechargeable', 'boolean'), field('expiry', 'expiry')
];
const CATEGORIES = [{ id: 'c1', name: 'Batteries', emoji: '🔋' }, { id: 'c2', name: 'Cables' }];
const BOXES = [{ id: 'b1', storage_id: 'S1-B1', box_name: 'Drawer', shelf_code: 'S1' }, { id: 'b2', storage_id: 'S1-B2', box_name: 'Tray', shelf_code: 'S1' }];

beforeEach(() => {
  vi.clearAllMocks();
  resetNotifications();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  categoriesService.getFields.mockImplementation(async (id) => ({ data: id === 'c1' ? FIELDS.map((item) => ({ ...item })) : [field('length', 'text', { category_id: 'c2' })] }));
  entriesService.create.mockResolvedValue({ data: {} });
  entriesService.update.mockResolvedValue({ data: {} });
});

describe('required fields', () => {
  it('FieldInput asks for a value on every kind of input except true/false', () => {
    const required = (item) => mount(FieldInput, { props: { field: { ...item, is_required: true }, modelValue: '' } });
    expect(required(FIELDS[1]).get('input').attributes('required')).toBeDefined();
    expect(required(FIELDS[2]).get('input').attributes('required')).toBeDefined();
    expect(required(FIELDS[5]).get('input').attributes('required')).toBeDefined();
    expect(required(FIELDS[0]).get('select').attributes('required')).toBeDefined();
    expect(required(FIELDS[4]).get('input').attributes('required')).toBeUndefined();
    expect(mount(FieldInput, { props: { field: FIELDS[1], modelValue: '' } }).get('input').attributes('required')).toBeUndefined();
  });

  it('the item form marks a required field with a star', async () => {
    categoriesService.getFields.mockResolvedValue({ data: FIELDS.map((item) => (item.key === 'model' ? { ...item, is_required: true } : { ...item })) });
    mountWithHost(EntryFormModal, { categories: CATEGORIES, boxes: BOXES, categoryId: 'c1' });
    await flushPromises();
    expect(document.body.textContent).toContain('Model *');
    expect(document.body.textContent).not.toContain('Mah *');
  });
});

describe('a hidden Name field', () => {
  const withHiddenName = FIELDS.map((item) => ({ ...item }));
  withHiddenName.unshift(field('name', 'text', { label: 'Name', is_important: true, is_core: true, is_hidden: true }));

  it('is not in the item form, and an existing name is kept when the item is saved', async () => {
    categoriesService.getFields.mockResolvedValue({ data: withHiddenName });
    const wrapper = mountWithHost(EntryFormModal, { categories: CATEGORIES, boxes: BOXES, categoryId: 'c1', item: { id: 'e9', category_id: 'c1', quantity: 1, notes: '', container_id: 'b1', values: { name: 'Keep me', company: 'Duracell' } } });
    await flushPromises();
    expect(wrapper.find('[aria-label="Name"]').exists()).toBe(false);
    expect(wrapper.find('[aria-label="Company"]').exists()).toBe(true);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(entriesService.update.mock.calls[0][1].values.name).toBe('Keep me');
  });

  it('is not a column of the bulk form', async () => {
    categoriesService.getFields.mockResolvedValue({ data: withHiddenName });
    const wrapper = mountWithHost(BulkEntryFormModal, { categories: CATEGORIES, boxes: BOXES, categoryId: 'c1' });
    await flushPromises();
    expect(wrapper.findAll('thead th').map((th) => th.text())).not.toContain('Name');
    expect(wrapper.findAll('thead th').map((th) => th.text())).toContain('Company');
  });
});

describe('FieldInput', () => {
  it('lists dropdown values alphabetically', () => {
    const unsorted = { ...FIELDS[0], options: [{ value: 'varta' }, { value: 'Duracell' }, { value: 'Energizer' }] };
    const wrapper = mount(FieldInput, { props: { field: unsorted, modelValue: '' } });
    const listed = wrapper.findAll('option').map((option) => option.text());
    const values = listed.filter((text) => ['Duracell', 'Energizer', 'varta'].includes(text));
    expect(values).toEqual(['Duracell', 'Energizer', 'varta']);
  });

  const mountField = (item, modelValue = '', props = {}) => mount(FieldInput, { props: { field: item, modelValue, ...props } });

  it('uses a text box for text and sends what is typed', async () => {
    const wrapper = mountField(FIELDS[1], 'abc');
    expect(wrapper.get('input[type="text"]').element.value).toBe('abc');
    await wrapper.get('input').setValue('xyz');
    expect(wrapper.emitted('update:modelValue')).toEqual([['xyz']]);
  });

  it('uses a number box for integers (whole steps) and decimals, sending numbers and an empty string when cleared', async () => {
    const integer = mountField(FIELDS[2], 5);
    expect(integer.get('input').attributes('step')).toBe('1');
    await integer.get('input').setValue('12');
    await integer.get('input').setValue('');
    expect(integer.emitted('update:modelValue')).toEqual([[12], ['']]);
    const decimal = mountField(FIELDS[3]);
    expect(decimal.get('input').attributes('step')).toBe('any');
    await decimal.get('input').setValue('1.5');
    expect(decimal.emitted('update:modelValue')).toEqual([[1.5]]);
  });

  it('uses a date box for expiry fields', async () => {
    const wrapper = mountField(FIELDS[5], '2030-05-06');
    expect(wrapper.get('input[type="date"]').element.value).toBe('2030-05-06');
    await wrapper.get('input').setValue('2031-01-01');
    expect(wrapper.emitted('update:modelValue')).toEqual([['2031-01-01']]);
  });

  it('uses a checkbox for true/false, with the label unless compact', async () => {
    const wrapper = mountField(FIELDS[4], true);
    expect(wrapper.get('input').element.checked).toBe(true);
    expect(wrapper.text()).toContain('Rechargeable');
    await wrapper.get('input').setValue(false);
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]]);
    expect(mountField(FIELDS[4], false, { compact: true }).text()).toBe('');
  });

  it('offers the field’s options and saves a new one through the field', async () => {
    fieldsService.addOption.mockResolvedValue({ data: {} });
    const wrapper = mountField(FIELDS[0], 'Varta');
    expect(wrapper.findAll('option').map((option) => option.text())).toEqual(['-- Select Company --', '-- New entry --', 'Duracell', 'Varta']);
    await wrapper.get('select').setValue('Duracell');
    expect(wrapper.emitted('update:modelValue')).toEqual([['Duracell']]);
    const select = wrapper.get('select');
    const addValue = select.findAll('option')[1].element.value;
    await select.setValue(addValue);
    await wrapper.get('input[type="text"]').setValue('Energizer');
    await wrapper.get('.add-confirm').trigger('click');
    await flushPromises();
    expect(fieldsService.addOption).toHaveBeenCalledWith('f-company', 'Energizer');
    expect(wrapper.emitted('option-added')).toEqual([[FIELDS[0], 'Energizer']]);
    expect(wrapper.emitted('update:modelValue').at(-1)).toEqual(['Energizer']);
  });
});

describe('EntryFormModal', () => {
  const mountForm = async (props = {}) => {
    const wrapper = mountWithHost(EntryFormModal, { categories: CATEGORIES, boxes: BOXES, categoryId: 'c1', ...props });
    await flushPromises();
    return wrapper;
  };
  const input = (wrapper, label) => wrapper.get(`[aria-label="${label}"]`);

  it('shows an input for every field of the category and no category choice when one is open', async () => {
    const wrapper = await mountForm();
    expect(categoriesService.getFields).toHaveBeenCalledWith('c1');
    expect(wrapper.find('select[aria-label="Category"]').exists()).toBe(false);
    expect(wrapper.findAll('.form-group > label').map((label) => label.text().replace(/\s+/g, ' ').trim()).filter(Boolean))
      .toEqual(['Company', 'Model', 'Mah', 'Voltage', 'Rechargeable', 'Expiry', 'Container *', 'Quantity', 'Notes']);
  });

  it('uses the fields the list already has instead of asking again', async () => {
    const wrapper = await mountForm({ categoryFields: FIELDS });
    expect(categoriesService.getFields).not.toHaveBeenCalled();
    expect(input(wrapper, 'Model').exists()).toBe(true);
  });

  it('saves a new item with its values, container, quantity and notes', async () => {
    const wrapper = await mountForm();
    await input(wrapper, 'Company').setValue('Varta');
    await input(wrapper, 'Model').setValue(' AA Plus ');
    await input(wrapper, 'Mah').setValue('2000');
    await input(wrapper, 'Rechargeable').setValue(true);
    await input(wrapper, 'Container').setValue('b2');
    await input(wrapper, 'Quantity').setValue('4');
    await input(wrapper, 'Notes').setValue('spare');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(entriesService.create).toHaveBeenCalledWith({
      category_id: 'c1', container_id: 'b2', quantity: 4, notes: 'spare',
      values: { company: 'Varta', model: 'AA Plus', mah: 2000, voltage: null, rechargeable: true, expiry: null }
    });
    expect(wrapper.findComponent(EntryFormModal).emitted('saved')).toHaveLength(1);
  });

  it('asks for a category when none is open, then loads its fields and starts them from scratch', async () => {
    const wrapper = await mountForm({ categoryId: '' });
    expect(wrapper.find('[aria-label="Model"]').exists()).toBe(false);
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined();
    expect(wrapper.findAll('select[aria-label="Category"] option').map((option) => option.text())).toEqual(['Select Category', '🔋 Batteries', 'Cables']);
    await wrapper.get('select[aria-label="Category"]').setValue('c1');
    await flushPromises();
    await input(wrapper, 'Model').setValue('keep?');
    await wrapper.get('select[aria-label="Category"]').setValue('c2');
    await flushPromises();
    expect(wrapper.find('[aria-label="Model"]').exists()).toBe(false);
    expect(input(wrapper, 'Length').element.value).toBe('');
  });

  it('a required field that an old item never had stays optional while editing, but is required for a new item and once filled', async () => {
    const required = FIELDS.map((item) => (item.key === 'model' ? { ...item, is_required: true } : item));
    const old = { id: 'e2', category_id: 'c1', quantity: 1, notes: '', container_id: 'b1', values: { company: 'Duracell', model: null } };
    const editing = await mountForm({ item: old, categoryFields: required });
    expect(input(editing, 'Model').element.validity.valueMissing).toBe(false);
    const filled = await mountForm({ item: { ...old, values: { company: 'Duracell', model: 'X' } }, categoryFields: required });
    expect(input(filled, 'Model').element.validity.valueMissing).toBe(false);
    await input(filled, 'Model').setValue('');
    expect(input(filled, 'Model').element.validity.valueMissing).toBe(true);
    const adding = await mountForm({ categoryFields: required });
    expect(input(adding, 'Model').element.validity.valueMissing).toBe(true);
  });

  it('edits an item: starts from its values, sends them to update, and cannot change category', async () => {
    const item = { id: 'e1', category_id: 'c1', quantity: 3, notes: 'old', container_id: 'b1', values: { company: 'Duracell', model: 'X', mah: 1, voltage: 1.5, rechargeable: true, expiry: '2030-01-01' } };
    const wrapper = await mountForm({ item });
    expect(input(wrapper, 'Company').element.value).toBe('Duracell');
    expect(input(wrapper, 'Mah').element.value).toBe('1');
    expect(input(wrapper, 'Rechargeable').element.checked).toBe(true);
    expect(input(wrapper, 'Container').element.value).toBe('b1');
    expect(input(wrapper, 'Quantity').element.value).toBe('3');
    expect(wrapper.find('select[aria-label="Category"]').exists()).toBe(false);
    await input(wrapper, 'Model').setValue('');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(entriesService.update).toHaveBeenCalledWith('e1', {
      container_id: 'b1', quantity: 3, notes: 'old',
      values: { company: 'Duracell', model: null, mah: 1, voltage: 1.5, rechargeable: true, expiry: '2030-01-01' }
    });
    expect(entriesService.create).not.toHaveBeenCalled();
  });

  it('edits with the fields the list gave', async () => {
    const item = { id: 'e1', category_id: 'c1', quantity: 1, notes: '', container_id: 'b1', values: { model: 'Z' } };
    const wrapper = await mountForm({ item, categoryFields: FIELDS });
    expect(input(wrapper, 'Model').element.value).toBe('Z');
    expect(categoriesService.getFields).not.toHaveBeenCalled();
  });

  it('shows why a save failed and stays open', async () => {
    entriesService.create.mockRejectedValue({ response: { status: 400, data: { error: 'Company must be one of the values defined for this field' } } });
    const wrapper = await mountForm();
    await input(wrapper, 'Container').setValue('b1');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(toastTexts(wrapper)).toEqual(['Company must be one of the values defined for this field']);
    expect(wrapper.findComponent(EntryFormModal).emitted('saved')).toBeUndefined();
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined();
  });

  it('says so when the fields cannot be loaded', async () => {
    categoriesService.getFields.mockRejectedValue({ response: { data: { error: 'Boom' } } });
    const wrapper = await mountForm();
    expect(toastTexts(wrapper)).toEqual(['Boom']);
    expect(wrapper.find('[aria-label="Model"]').exists()).toBe(false);
  });

  it('adds a value saved from a dropdown to that field’s list, once', async () => {
    const wrapper = await mountForm({ categoryFields: FIELDS.map((item) => ({ ...item })) });
    const modal = wrapper.findComponent(EntryFormModal);
    const company = modal.findComponent(FieldInput);
    company.vm.$emit('option-added', FIELDS[0], 'Energizer');
    company.vm.$emit('option-added', FIELDS[0], 'Energizer');
    await flushPromises();
    expect(wrapper.findAll('option').map((option) => option.text()).filter((text) => text === 'Energizer')).toHaveLength(1);
  });
});

describe('BulkEntryFormModal', () => {
  const mountBulk = async (props = {}) => {
    const wrapper = mountWithHost(BulkEntryFormModal, { categories: CATEGORIES, boxes: BOXES, categoryId: 'c1', ...props });
    await flushPromises();
    return wrapper;
  };
  const rows = (wrapper) => wrapper.findAll('tbody tr');

  it('starts with two rows for the open category, one column per field', async () => {
    const wrapper = await mountBulk();
    expect(rows(wrapper)).toHaveLength(2);
    expect(wrapper.findAll('thead th').map((th) => th.text())).toEqual(['#', 'Company', 'Model', 'Mah', 'Voltage', 'Rechargeable', 'Expiry', 'Container *', 'Quantity', 'Notes', 'Actions']);
  });

  it('saves every row with the shared container and closes when all are saved', async () => {
    const wrapper = await mountBulk();
    await wrapper.get('[aria-label="Shared Container"]').setValue('b1');
    for (const [index, row] of rows(wrapper).entries()) {
      await row.get('[aria-label="Model"]').setValue(`Model ${index + 1}`);
      await row.get('[aria-label="Quantity"]').setValue(String(index + 1));
    }
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(entriesService.create).toHaveBeenCalledTimes(2);
    expect(entriesService.create.mock.calls[1][0]).toMatchObject({ category_id: 'c1', container_id: 'b1', quantity: 2, values: { model: 'Model 2', rechargeable: false } });
    expect(wrapper.findComponent(BulkEntryFormModal).emitted('saved')).toHaveLength(1);
    expect(wrapper.findComponent(BulkEntryFormModal).emitted('close')).toHaveLength(1);
    expect(toastTexts(wrapper)).toEqual(['2 items added.']);
  });

  it('keeps the rows that failed, each with its own message, and a row’s own container wins', async () => {
    entriesService.create.mockRejectedValueOnce({ response: { status: 400, data: { error: 'Bad row' } } }).mockResolvedValueOnce({ data: {} });
    const wrapper = await mountBulk();
    await wrapper.get('[aria-label="Shared Container"]').setValue('b1');
    await rows(wrapper)[1].get('[aria-label="Container"]').setValue('b2');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(rows(wrapper)).toHaveLength(1);
    expect(rows(wrapper)[0].get('.row-error').text()).toBe('Bad row');
    expect(entriesService.create.mock.calls[1][0].container_id).toBe('b2');
    expect(toastTexts(wrapper)).toEqual(['1 item added.']);
    expect(wrapper.findComponent(BulkEntryFormModal).emitted('close')).toBeUndefined();
  });

  it('duplicates and removes rows', async () => {
    const wrapper = await mountBulk();
    await rows(wrapper)[0].get('[aria-label="Model"]').setValue('Copy me');
    await wrapper.get('button[aria-label="Duplicate row 1"]').trigger('click');
    expect(rows(wrapper)).toHaveLength(3);
    expect(rows(wrapper)[2].get('[aria-label="Model"]').element.value).toBe('Copy me');
    await wrapper.get('button[aria-label="Remove row 3"]').trigger('click');
    expect(rows(wrapper)).toHaveLength(2);
    await wrapper.get('button.add-row').trigger('click');
    expect(rows(wrapper)).toHaveLength(3);
  });

  it('loads another category’s fields, keeping the rows of each, and goes back to the other category once one is saved', async () => {
    const wrapper = await mountBulk({ categoryId: '' });
    expect(wrapper.find('table').exists()).toBe(false);
    expect(wrapper.get('button.save-button').attributes('disabled')).toBeDefined();
    await wrapper.get('[aria-label="Category"]').setValue('c2');
    await flushPromises();
    expect(wrapper.findAll('thead th').map((th) => th.text())).toContain('Length');
    await wrapper.get('[aria-label="Category"]').setValue('c1');
    await flushPromises();
    await wrapper.get('[aria-label="Category"]').setValue('c2');
    expect(categoriesService.getFields).toHaveBeenCalledTimes(2);
    await wrapper.get('[aria-label="Shared Container"]').setValue('b1');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(entriesService.create).toHaveBeenCalledTimes(2);
    expect(wrapper.findAll('thead th').map((th) => th.text())).toContain('Model');
    expect(wrapper.findComponent(BulkEntryFormModal).emitted('close')).toBeUndefined();
  });

  it('closes the dialog when it cannot load the fields of the chosen category', async () => {
    categoriesService.getFields.mockRejectedValue({ response: { data: { error: 'Boom' } } });
    const wrapper = await mountBulk();
    expect(toastTexts(wrapper)).toEqual(['Boom']);
    expect(wrapper.find('table').exists()).toBe(false);
  });

  it('does not close while saving and adds a dropdown value to the field list', async () => {
    const wrapper = await mountBulk();
    const modal = wrapper.findComponent(BulkEntryFormModal);
    modal.findComponent(FieldInput).vm.$emit('option-added', FIELDS[0], 'Energizer');
    modal.findComponent(FieldInput).vm.$emit('option-added', FIELDS[0], 'Energizer');
    await flushPromises();
    expect(wrapper.findAll('tbody tr')[0].findAll('option').map((option) => option.text())).toContain('Energizer');
    await wrapper.get('button[type="button"]:not(.add-row):not([aria-label])').trigger('click');
    expect(modal.emitted('close')).toHaveLength(1);
  });
});

describe('EntryFormModal while fields load', () => {
  const mountForm = async (props = {}) => {
    const wrapper = mountWithHost(EntryFormModal, { categories: CATEGORIES, boxes: BOXES, categoryId: '', ...props });
    await flushPromises();
    return wrapper;
  };
  const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
    return { promise, resolve, reject };
  };

  it('cannot be saved until the chosen category’s fields have loaded', async () => {
    const slow = deferred();
    categoriesService.getFields.mockReturnValueOnce(slow.promise);
    const wrapper = await mountForm();
    await wrapper.get('select[aria-label="Category"]').setValue('c1');
    await flushPromises();
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[aria-label="Container"]').setValue('b1');
    await wrapper.get('form').trigger('submit');
    expect(entriesService.create).not.toHaveBeenCalled();
    slow.resolve({ data: FIELDS });
    await flushPromises();
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined();
  });

  it('cannot be saved when the fields failed to load', async () => {
    categoriesService.getFields.mockRejectedValue({ response: { data: { error: 'Boom' } } });
    const wrapper = await mountForm({ categoryId: 'c1' });
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[aria-label="Container"]').setValue('b1');
    await wrapper.get('form').trigger('submit');
    expect(entriesService.create).not.toHaveBeenCalled();
  });

  it('ignores the fields of a category that was replaced while it loaded', async () => {
    const first = deferred();
    categoriesService.getFields.mockReturnValueOnce(first.promise);
    const wrapper = await mountForm();
    await wrapper.get('select[aria-label="Category"]').setValue('c1');
    await wrapper.get('select[aria-label="Category"]').setValue('c2');
    await flushPromises();
    first.resolve({ data: FIELDS });
    await flushPromises();
    expect(wrapper.find('[aria-label="Model"]').exists()).toBe(false);
    expect(wrapper.find('[aria-label="Length"]').exists()).toBe(true);
    const failing = deferred();
    categoriesService.getFields.mockReturnValueOnce(failing.promise);
    await wrapper.get('select[aria-label="Category"]').setValue('c1');
    await wrapper.get('select[aria-label="Category"]').setValue('c2');
    await flushPromises();
    failing.reject(new Error('late'));
    await flushPromises();
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined();
    expect(toastTexts(wrapper)).toEqual([]);
  });

  it('tells its parent about a dropdown value added in the form', async () => {
    const wrapper = await mountForm({ categoryId: 'c1', categoryFields: FIELDS.map((item) => ({ ...item })) });
    wrapper.findComponent(FieldInput).vm.$emit('option-added', FIELDS[0], 'Energizer');
    expect(wrapper.findComponent(EntryFormModal).emitted('option-added')).toEqual([[FIELDS[0], 'Energizer']]);
  });
});

describe('BulkEntryFormModal while categories change', () => {
  const mountBulk = async (props = {}) => {
    const wrapper = mountWithHost(BulkEntryFormModal, { categories: CATEGORIES, boxes: BOXES, categoryId: '', ...props });
    await flushPromises();
    return wrapper;
  };

  it('keeps the current category when an earlier category’s fields fail late', async () => {
    let fail;
    categoriesService.getFields.mockImplementationOnce(() => new Promise((resolve, reject) => { fail = reject; }));
    const wrapper = await mountBulk();
    await wrapper.get('[aria-label="Category"]').setValue('c1');
    await wrapper.get('[aria-label="Category"]').setValue('c2');
    await flushPromises();
    expect(wrapper.findAll('thead th').map((th) => th.text())).toContain('Length');
    fail({ response: { data: { error: 'Late failure' } } });
    await flushPromises();
    expect(wrapper.get('[aria-label="Category"]').element.value).toBe('c2');
    expect(wrapper.findAll('tbody tr')).toHaveLength(2);
    expect(toastTexts(wrapper)).toEqual(['Late failure']);
  });

  it('starts with fresh rows when a category whose rows were all saved is chosen again', async () => {
    const wrapper = await mountBulk();
    await wrapper.get('[aria-label="Category"]').setValue('c2');
    await flushPromises();
    await wrapper.get('button.add-row').trigger('click');
    await wrapper.get('[aria-label="Category"]').setValue('c1');
    await flushPromises();
    await wrapper.get('[aria-label="Shared Container"]').setValue('b1');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    // c1 is done; c2 still has its three rows and is now shown
    expect(wrapper.get('[aria-label="Category"]').element.value).toBe('c2');
    expect(wrapper.findAll('tbody tr')).toHaveLength(3);
    await wrapper.get('[aria-label="Category"]').setValue('c1');
    await flushPromises();
    expect(wrapper.findAll('tbody tr')).toHaveLength(2);
    await wrapper.get('button.add-row').trigger('click');
    expect(wrapper.findAll('tbody tr')).toHaveLength(3);
  });

  it('saves the rows of the category it started with', async () => {
    const wrapper = await mountBulk({ categoryId: 'c1' });
    await wrapper.get('[aria-label="Shared Container"]').setValue('b1');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    for (const [body] of entriesService.create.mock.calls) {
      expect(Object.keys(body.values)).toEqual(['company', 'model', 'mah', 'voltage', 'rechargeable', 'expiry']);
    }
  });
});
