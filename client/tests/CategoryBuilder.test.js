import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import CategoryBuilder from '../src/components/CategoryBuilder.vue';
import { categoriesService, fieldsService } from '../src/services/api.js';
import { resetAuth, useAuth } from '../src/composables/useAuth.js';
import { categoriesVersion } from '../src/composables/categoryChanges.js';
import { resetNotifications } from '../src/composables/useNotifications.js';
import { confirmButton, mountWithHost, toastTexts } from './helpers.js';

vi.mock('../src/services/api.js', () => ({
  categoriesService: { getAll: vi.fn(), getFields: vi.fn(), reorderFields: vi.fn(), create: vi.fn(), update: vi.fn(), createField: vi.fn(), delete: vi.fn(), move: vi.fn(), movePreview: vi.fn() },
  fieldsService: { addOption: vi.fn(), update: vi.fn(), remove: vi.fn(), renameOption: vi.fn(), removeOption: vi.fn(), migrateDelete: vi.fn() }
}));

const field = (id, label, type, extra = {}) => ({ id, key: label.toLowerCase(), label, type, is_important: false, yellow_days: null, red_days: null, options: [], ...extra });
const FIELDS = [
  field('f1', 'Size', 'dropdown', { sort_order: 0, is_important: true, options: [{ id: 'o1', value: 'M3' }, { id: 'o2', value: 'M4' }] }),
  field('f2', 'Expires', 'expiry', { sort_order: 1, yellow_days: 90, red_days: 0 }),
  field('f3', 'Notes2', 'text', { sort_order: 2 })
];
const conflict = (inUse) => ({ response: { status: 409, data: { error: 'in use', in_use: inUse } } });

let wrapper;
const buttonNamed = (label) => wrapper.findAll('button').find((button) => button.text() === label);
const byLabel = (label) => wrapper.get(`[aria-label="${label}"]`);

// The fields start collapsed; most tests need their controls, so they are expanded unless asked not to
async function open(role = 'admin', { collapsed = false } = {}) {
  Object.assign(useAuth().state, { loaded: true, access: role });
  wrapper = mountWithHost(CategoryBuilder);
  await flushPromises();
  if (!collapsed && buttonNamed('Expand all')) {
    await buttonNamed('Expand all').trigger('click');
    await flushPromises();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  resetAuth();
  resetNotifications();
  categoriesService.getAll.mockResolvedValue({ data: [{ id: 'c1', name: 'Screws', emoji: '🔩' }, { id: 'c2', name: 'Cables' }] });
  categoriesService.getFields.mockResolvedValue({ data: FIELDS });
  categoriesService.create.mockResolvedValue({ data: { id: 'c3', name: 'Servos', emoji: '🤖' } });
  categoriesService.update.mockResolvedValue({ data: {} });
  categoriesService.createField.mockResolvedValue({ data: {} });
  categoriesService.reorderFields.mockResolvedValue({ data: [] });
  for (const name of ['addOption', 'update', 'remove', 'renameOption', 'removeOption']) fieldsService[name].mockResolvedValue({ data: {} });
});


describe('dropdown values order', () => {
  it('lists the values of a dropdown field alphabetically', async () => {
    categoriesService.getFields.mockResolvedValue({ data: [field('f1', 'Size', 'dropdown', { options: [{ id: 'o1', value: 'zinc' }, { id: 'o2', value: 'Black' }, { id: 'o3', value: 'alu' }] }), field('f2', 'Note', 'text')] });
    await open();
    const values = wrapper.findAll('.option-row input:not([aria-label="New value"])').map((input) => input.element.value);
    expect(values).toEqual(['alu', 'Black', 'zinc']);
  });
});

describe('CategoryBuilder', () => {
  it('lists the categories and shows the fields of the first one', async () => {
    await open();
    expect(wrapper.findAll('.category-pick').map((button) => button.text())).toEqual(['🔩 Screws', '📁 Cables']);
    expect(categoriesService.getFields).toHaveBeenCalledWith('c1');
    expect(wrapper.findAll('.field-row strong').map((item) => item.text())).toEqual(['Size', 'Expires', 'Notes2']);
    expect(wrapper.text()).toContain('yellow at 90 days, red at 0 days');
    expect(wrapper.get('.field-row strong').classes()).toContain('important');
    expect(wrapper.findAll('.option-row input').map((input) => input.element.value)).toContain('M3');
  });

  it('creates a category with an emoji, tells the sidebar and opens it', async () => {
    await open();
    const before = categoriesVersion.value;
    await byLabel('New category emoji').setValue('🤖');
    await byLabel('New category name').setValue('Servos');
    await buttonNamed('Add category').trigger('click');
    await flushPromises();
    expect(categoriesService.create).toHaveBeenCalledWith('Servos', '🤖');
    expect(categoriesVersion.value).toBe(before + 1);
    expect(categoriesService.getFields).toHaveBeenLastCalledWith('c3');
  });

  it('renames a category and changes its emoji only when something changed', async () => {
    await open();
    expect(buttonNamed('Save').attributes('disabled')).toBeDefined();
    await byLabel('Category name').setValue('Screws and bolts');
    await byLabel('Category emoji').setValue('🪛');
    await buttonNamed('Save').trigger('click');
    await flushPromises();
    expect(categoriesService.update).toHaveBeenCalledWith('c1', { name: 'Screws and bolts', emoji: '🪛' });
  });

  it('adds a dropdown field with its values, and an expiry field with thresholds', async () => {
    await open();
    await buttonNamed('Add field').trigger('click');
    await byLabel('Field label').setValue('Finish');
    await byLabel('Field type').setValue('dropdown');
    await byLabel('Dropdown values').setValue('Zinc\n Black \nZinc\n');
    await buttonNamed('Add field').trigger('click');
    await flushPromises();
    expect(categoriesService.createField).toHaveBeenLastCalledWith('c1', { label: 'Finish', type: 'dropdown', is_important: false, is_required: false, options: ['Zinc', 'Black'] });

    await buttonNamed('Add field').trigger('click');
    await byLabel('Field label').setValue('Best before');
    await byLabel('Field type').setValue('expiry');
    await byLabel('Yellow days').setValue('30');
    await byLabel('Red days').setValue('');
    await buttonNamed('Add field').trigger('click');
    await flushPromises();
    expect(categoriesService.createField).toHaveBeenLastCalledWith('c1', { label: 'Best before', type: 'expiry', is_important: false, is_required: false, yellow_days: 30, red_days: null });
  });

  it('edits a field and flips the important flag', async () => {
    await open();
    await byLabel('Edit Notes2').trigger('click');
    await byLabel('Field label').setValue('Remarks');
    await buttonNamed('Save field').trigger('click');
    await flushPromises();
    expect(fieldsService.update).toHaveBeenCalledWith('f3', { label: 'Remarks', type: 'text', is_important: false, is_required: false });
    await byLabel('Notes2 is important').setValue(true);
    await flushPromises();
    expect(fieldsService.update).toHaveBeenLastCalledWith('f3', { is_important: true });
  });

  it('picks the field that titles the item cards on phones, except dates and yes/no fields', async () => {
    await open();
    await byLabel('Notes2 is the card title').setValue(true);
    await flushPromises();
    expect(fieldsService.update).toHaveBeenLastCalledWith('f3', { is_card_title: true });
    expect(wrapper.text()).not.toContain('is the card title');
    expect(wrapper.findAll('input[aria-label$="is the card title"]').length).toBe(FIELDS.filter((item) => !['boolean', 'expiry'].includes(item.type)).length);
  });

  it('marks a field required or optional from its row', async () => {
    await open();
    await byLabel('Notes2 is required').setValue(true);
    await flushPromises();
    expect(fieldsService.update).toHaveBeenLastCalledWith('f3', { is_required: true });
  });

  it('keeps the core Name field: always important, cannot be deleted, can be required and moved', async () => {
    categoriesService.getFields.mockResolvedValue({ data: [
      field('n1', 'Name', 'text', { key: 'name', sort_order: 0, is_important: true, is_core: true }),
      ...FIELDS.map((item, index) => ({ ...item, sort_order: index + 1 }))
    ] });
    await open();
    expect(byLabel('Name is important').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[aria-label="Delete field Name"]').exists()).toBe(false);
    expect(wrapper.find('[aria-label="Delete field Size"]').exists()).toBe(true);
    await byLabel('Name is required').setValue(true);
    await flushPromises();
    expect(fieldsService.update).toHaveBeenLastCalledWith('n1', { is_required: true });
    await byLabel('Move Name down').trigger('click');
    await buttonNamed('Save order').trigger('click');
    await flushPromises();
    expect(categoriesService.reorderFields).toHaveBeenCalledWith('c1', ['f1', 'n1', 'f2', 'f3']);
    await byLabel('Edit Name').trigger('click');
    expect(byLabel('Field type').attributes('disabled')).toBeDefined();
  });

  it('lets the Name field be hidden unless it is required, and a required field not be hidden', async () => {
    const core = (extra = {}) => field('n1', 'Name', 'text', { key: 'name', sort_order: 0, is_important: true, is_core: true, ...extra });
    categoriesService.getFields.mockResolvedValue({ data: [core(), FIELDS[0]] });
    await open();
    expect(wrapper.find('[aria-label="Size is hidden"]').exists()).toBe(false);
    await byLabel('Name is hidden').setValue(true);
    await flushPromises();
    expect(fieldsService.update).toHaveBeenLastCalledWith('n1', { is_hidden: true });
  });

  it('shows Hidden as a status, and disables Required while hidden and Hidden while required', async () => {
    const core = (extra = {}) => field('n1', 'Name', 'text', { key: 'name', sort_order: 0, is_important: true, is_core: true, ...extra });
    categoriesService.getFields.mockResolvedValue({ data: [core({ is_hidden: true }), FIELDS[0]] });
    await open();
    expect(wrapper.text()).toContain('hidden');
    expect(byLabel('Name is required').attributes('disabled')).toBeDefined();
    wrapper.unmount();
    categoriesService.getFields.mockResolvedValue({ data: [core({ is_required: true }), FIELDS[0]] });
    await open();
    expect(byLabel('Name is hidden').attributes('disabled')).toBeDefined();
  });

  it('shows the fields collapsed, and opens one or all of them', async () => {
    await open('admin', { collapsed: true });
    expect(wrapper.findAll('.field-row strong').map((item) => item.text())).toEqual(['Size', 'Expires', 'Notes2']);
    expect(wrapper.find('[aria-label="Notes2 is important"]').exists()).toBe(false);
    await byLabel('Expand Notes2').trigger('click');
    expect(byLabel('Notes2 is important').exists()).toBe(true);
    expect(wrapper.find('[aria-label="Expires is important"]').exists()).toBe(false);
    await byLabel('Collapse Notes2').trigger('click');
    expect(wrapper.find('[aria-label="Notes2 is important"]').exists()).toBe(false);
    await buttonNamed('Expand all').trigger('click');
    expect(wrapper.find('[aria-label="Size is important"]').exists()).toBe(true);
    await buttonNamed('Collapse all').trigger('click');
    expect(wrapper.find('[aria-label="Size is important"]').exists()).toBe(false);
  });

  it('arranges with the arrows without saving until Save order, then saves every position in one request', async () => {
    await open();
    expect(byLabel('Move Size up').attributes('disabled')).toBeDefined();
    expect(byLabel('Move Notes2 down').attributes('disabled')).toBeDefined();
    expect(buttonNamed('Save order')).toBeUndefined();
    await byLabel('Move Expires up').trigger('click');
    expect(wrapper.findAll('.field-row strong').map((item) => item.text())).toEqual(['Expires', 'Size', 'Notes2']);
    expect(categoriesService.reorderFields).not.toHaveBeenCalled();
    categoriesService.getFields.mockResolvedValue({ data: [FIELDS[1], FIELDS[0], FIELDS[2]] });
    await buttonNamed('Save order').trigger('click');
    await flushPromises();
    expect(categoriesService.reorderFields).toHaveBeenCalledWith('c1', ['f2', 'f1', 'f3']);
    expect(fieldsService.update).not.toHaveBeenCalled();
    expect(buttonNamed('Save order')).toBeUndefined();
    expect(wrapper.findAll('.field-row strong').map((item) => item.text())).toEqual(['Expires', 'Size', 'Notes2']);
  });

  it('cancels an arrangement and puts the saved order back', async () => {
    await open();
    await byLabel('Move Size down').trigger('click');
    await buttonNamed('Cancel').trigger('click');
    expect(wrapper.findAll('.field-row strong').map((item) => item.text())).toEqual(['Size', 'Expires', 'Notes2']);
    expect(buttonNamed('Save order')).toBeUndefined();
  });

  it('moving a field back where it was is not a change', async () => {
    await open();
    await byLabel('Move Size down').trigger('click');
    await byLabel('Move Size up').trigger('click');
    expect(buttonNamed('Save order')).toBeUndefined();
  });

  it('reorders by dragging a field onto another one', async () => {
    await open();
    const rows = () => wrapper.findAll('.field-row');
    await rows()[2].get('.drag-handle').trigger('mousedown');
    expect(rows()[2].attributes('draggable')).toBe('true');
    await rows()[2].trigger('dragstart', { dataTransfer: { setData: () => {}, effectAllowed: '' } });
    await rows()[0].trigger('dragover');
    expect(rows()[0].classes()).toContain('drop-target');
    await rows()[0].trigger('drop');
    expect(wrapper.findAll('.field-row strong').map((item) => item.text())).toEqual(['Notes2', 'Size', 'Expires']);
    await buttonNamed('Save order').trigger('click');
    await flushPromises();
    expect(categoriesService.reorderFields).toHaveBeenCalledWith('c1', ['f3', 'f1', 'f2']);
    // Dropping a field on itself changes nothing
    await rows()[0].trigger('dragstart');
    await rows()[0].trigger('drop');
    await rows()[0].trigger('dragend');
  });

  it('keeps the arrangement and tells you when the order could not be saved', async () => {
    categoriesService.reorderFields.mockRejectedValue({ response: { status: 409, data: { error: 'The list of fields changed.' } } });
    await open();
    await byLabel('Move Size down').trigger('click');
    await buttonNamed('Save order').trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toContain('The list of fields changed.');
  });

  it('deletes an unused field at once and asks what to do with the values of one that is used', async () => {
    await open();
    await byLabel('Delete field Notes2').trigger('click');
    await flushPromises();
    expect(fieldsService.remove).toHaveBeenCalledWith('f3');

    fieldsService.remove.mockRejectedValueOnce(conflict(4));
    await byLabel('Delete field Expires').trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="dialog"]').text()).toContain('4 items have a value');
    // The values go into the notes by default
    await buttonNamed('Move values and delete field').trigger('click');
    await flushPromises();
    expect(fieldsService.migrateDelete).toHaveBeenCalledWith('f2', { to_notes: true });
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
  });

  it('keeps a field with values when the dialog is cancelled', async () => {
    await open();
    fieldsService.remove.mockRejectedValueOnce(conflict(1));
    await byLabel('Delete field Expires').trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="dialog"]').text()).toContain('1 item has a value');
    await buttonNamed('Cancel').trigger('click');
    await flushPromises();
    expect(fieldsService.remove).toHaveBeenCalledTimes(1);
    expect(fieldsService.migrateDelete).not.toHaveBeenCalled();
  });

  it('deletes an empty category at once and opens the choices for one that has items', async () => {
    await open();
    categoriesService.delete.mockResolvedValueOnce({ data: { deleted_items: 0, deleted_fields: 3 } });
    await buttonNamed('Delete category').trigger('click');
    await flushPromises();
    expect(categoriesService.delete).toHaveBeenCalledWith('c1');
    expect(toastTexts(wrapper)).toContain('Deleted Screws: 0 items and 3 fields.');

    categoriesService.delete.mockRejectedValueOnce(conflict(12));
    categoriesService.getFields.mockResolvedValue({ data: [] });
    await buttonNamed('Delete category').trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="dialog"]').text()).toContain('12 items are in this category');
  });

  it('shows a Save button while a dropdown value is edited', async () => {
    await open();
    const m3 = byLabel('Value M3');
    expect(wrapper.find('[aria-label="Save value M3"]').exists()).toBe(false);
    m3.element.value = 'M3.2';
    await m3.trigger('input');
    expect(byLabel('Value M3').element.value).toBe('M3.2'); // typing is not reset by the re-render
    await wrapper.get('[aria-label="Save value M3"]').trigger('click');
    await flushPromises();
    expect(fieldsService.renameOption).toHaveBeenCalledWith('o1', 'M3.2');
  });

  it('adds, renames and deletes dropdown values', async () => {
    await open();
    await byLabel('New value').setValue('M5');
    await buttonNamed('Add').trigger('click');
    await flushPromises();
    expect(fieldsService.addOption).toHaveBeenCalledWith('f1', 'M5');

    const m3 = byLabel('Value M3');
    m3.element.value = ' M3.5 ';
    await m3.trigger('change');
    await flushPromises();
    expect(fieldsService.renameOption).toHaveBeenCalledWith('o1', 'M3.5');

    await byLabel('Delete value M4').trigger('click');
    await flushPromises();
    expect(fieldsService.removeOption).toHaveBeenCalledWith('o2');

    fieldsService.removeOption.mockRejectedValueOnce(conflict(3));
    await byLabel('Delete value M3').trigger('click');
    await flushPromises();
    expect(wrapper.get('.confirm-box').text()).toContain('3 items use this value');
    await confirmButton(wrapper).trigger('click');
    await flushPromises();
    expect(fieldsService.removeOption).toHaveBeenLastCalledWith('o1', true);
  });

  it('shows the server message when something is refused', async () => {
    await open();
    fieldsService.update.mockRejectedValueOnce({ response: { status: 409, data: { error: 'This field already has values, so its type cannot be changed' } } });
    await byLabel('Edit Notes2').trigger('click');
    await byLabel('Field type').setValue('integer');
    await buttonNamed('Save field').trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toContain('This field already has values, so its type cannot be changed');
  });

  it('only shows the fields to someone without write access', async () => {
    await open('read');
    expect(wrapper.find('.new-category').exists()).toBe(false);
    expect(wrapper.find('.field-actions').exists()).toBe(false);
    expect(buttonNamed('Add field')).toBeUndefined();
    expect(wrapper.find('.option-row input[aria-label="New value"]').exists()).toBe(false);
  });

  it('says so when there are no categories, and when loading fails', async () => {
    categoriesService.getAll.mockResolvedValueOnce({ data: [] });
    await open();
    expect(wrapper.text()).toContain('No categories');
    categoriesService.getAll.mockRejectedValueOnce(new Error('down'));
    await open();
    expect(toastTexts(wrapper)).toContain('down');
  });
});
