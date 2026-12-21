import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import MoveCategoryModal from '../src/components/MoveCategoryModal.vue';
import FieldMigrateModal from '../src/components/FieldMigrateModal.vue';
import { canMove, conversion, suggestMapping } from '../src/config/fieldConversion.js';
import { categoriesService, fieldsService } from '../src/services/api.js';
import { resetNotifications } from '../src/composables/useNotifications.js';
import { mountWithHost, toastTexts } from './helpers.js';
import { deletedMessage } from '../src/config/categoryMessages.js';

vi.mock('../src/services/api.js', () => ({
  categoriesService: { getFields: vi.fn(), movePreview: vi.fn(), move: vi.fn(), delete: vi.fn() },
  fieldsService: { migrateDelete: vi.fn(), remove: vi.fn() }
}));

const f = (id, label, type, extra = {}) => ({ id, key: label.toLowerCase(), label, type, options: [], ...extra });

describe('field conversion rules', () => {
  it('moves between the same types, widens integers, writes text, and fills dropdowns', () => {
    expect(conversion('text', 'text')).toBe('same');
    expect(conversion('dropdown', 'dropdown')).toBe('options');
    expect(conversion('integer', 'decimal')).toBe('same');
    expect(conversion('decimal', 'integer')).toBeNull();
    expect(conversion('boolean', 'text')).toBe('to_text');
    expect(conversion('dropdown', 'text')).toBe('same');
    expect(conversion('text', 'dropdown')).toBe('options');
    expect(conversion('boolean', 'dropdown')).toBeNull();
    expect(canMove(f('a', 'A', 'integer'), f('b', 'B', 'decimal'))).toBe(true);
  });

  it('suggests a field with the same label or key, once each', () => {
    const source = [f('s1', 'Size', 'text'), f('s2', 'Colour', 'dropdown'), f('s3', 'Weight', 'integer'), f('s4', 'size', 'text', { key: 'other' })];
    const target = [f('t1', 'size', 'text'), f('t2', 'Colour', 'text'), f('t3', 'Weight', 'boolean')];
    expect(suggestMapping(source, target)).toEqual({ s1: 't1', s2: 't2', s3: '', s4: '' });
  });
});

it('words the deletion result with its counts', () => {
  expect(deletedMessage('X', { deleted_items: 3, deleted_fields: 1 })).toBe('Deleted X: 3 items and 1 field.');
  expect(deletedMessage('X')).toBe('Deleted X: 0 items and 0 fields.');
});

describe('MoveCategoryModal', () => {
  const category = { id: 'c1', name: 'Old' };
  const categories = [category, { id: 'c2', name: 'New', emoji: '🆕' }];
  const sourceFields = [f('s1', 'Size', 'text'), f('s2', 'Voltage', 'decimal')];
  const targetFields = [f('t1', 'Size', 'text'), f('t2', 'Volts', 'decimal')];
  let wrapper;
  const open = async (props = {}) => {
    wrapper = mountWithHost(MoveCategoryModal, { category, count: 5, sourceFields, categories, ...props });
    await flushPromises();
  };
  const button = (label) => wrapper.findAll('button').find((item) => item.text().includes(label));

  beforeEach(() => {
    vi.clearAllMocks();
    resetNotifications();
    categoriesService.getFields.mockResolvedValue({ data: targetFields });
    categoriesService.movePreview.mockResolvedValue({ data: { entries: 5, target: 'New', dropped: [{ field_id: 's2', label: 'Voltage', values: 3 }], new_options: [{ field_id: 't1', label: 'Size', values: ['XL'] }] } });
    categoriesService.move.mockResolvedValue({ data: { moved: 5, source_after: 0, target_after: 17 } });
    categoriesService.delete.mockResolvedValue({ data: { deleted_items: 1, deleted_fields: 2 } });
  });

  it('suggests the mapping, previews the move, and moves with the chosen mapping', async () => {
    await open();
    expect(categoriesService.getFields).toHaveBeenCalledWith('c2');
    expect(wrapper.get('[aria-label="Where Size goes"]').element.value).toBe('t1');
    expect(wrapper.get('[aria-label="Where Voltage goes"]').element.value).toBe('');
    expect(categoriesService.movePreview).toHaveBeenLastCalledWith('c1', { target_id: 'c2', delete_source: true, mapping: [{ from_field_id: 's1', to_field_id: 't1' }] });
    expect(wrapper.text()).toContain('5 items will move to New');
    expect(wrapper.text()).toContain('Voltage: 3 values will be lost');
    expect(wrapper.text()).toContain('New choices added to Size: XL');

    await wrapper.get('[aria-label="Where Voltage goes"]').setValue('t2');
    await flushPromises();
    expect(categoriesService.movePreview).toHaveBeenLastCalledWith('c1', expect.objectContaining({ mapping: [{ from_field_id: 's1', to_field_id: 't1' }, { from_field_id: 's2', to_field_id: 't2' }] }));
    // A field already used is no longer offered for another one
    expect([...wrapper.get('[aria-label="Where Size goes"]').findAll('option')].map((option) => option.element.value)).toEqual(['', 't1']);

    await wrapper.get('input[type="checkbox"]').setValue(false);
    await flushPromises();
    await button('Move 5 items').trigger('click');
    await flushPromises();
    expect(categoriesService.move).toHaveBeenCalledWith('c1', { target_id: 'c2', delete_source: false, mapping: [{ from_field_id: 's1', to_field_id: 't1' }, { from_field_id: 's2', to_field_id: 't2' }] });
    expect(toastTexts(wrapper)).toContain('5 items moved from Old (now 0) to New (now 17).');
    expect(wrapper.findComponent(MoveCategoryModal).emitted('done')).toHaveLength(1);
  });

  it('turns Move off while a changed mapping is being checked, and ignores an older answer', async () => {
    await open();
    expect(button('Move 5 items').attributes('disabled')).toBeUndefined();
    let answer;
    categoriesService.movePreview.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await wrapper.get('[aria-label="Where Voltage goes"]').setValue('t2');
    await flushPromises();
    expect(wrapper.find('.preview').exists()).toBe(false);
    expect(button('Move 5 items').attributes('disabled')).toBeDefined();
    answer({ data: { entries: 5, target: 'New', dropped: [], new_options: [] } });
    await flushPromises();
    expect(button('Move 5 items').attributes('disabled')).toBeUndefined();
    expect(wrapper.find('.preview').exists()).toBe(true);
  });

  it('ignores a preview of the old target that arrives after the target was changed', async () => {
    await open({ categories: [...categories, { id: 'c3', name: 'Third' }] });
    let late;
    categoriesService.movePreview.mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }));
    await wrapper.get('[aria-label="Where Voltage goes"]').setValue('t2');
    await flushPromises();
    // The target changes while its fields load; the answer for the old one then arrives
    let fields;
    categoriesService.getFields.mockImplementationOnce(() => new Promise((resolve) => { fields = resolve; }));
    await wrapper.get('select[aria-label="Move items to"]').setValue('c3');
    await flushPromises();
    late({ data: { entries: 5, target: 'New', dropped: [], new_options: [] } });
    await flushPromises();
    expect(wrapper.find('.preview').exists()).toBe(false);
    expect(button('Move 5 items').attributes('disabled')).toBeDefined();
    fields({ data: targetFields });
    await flushPromises();
    expect(wrapper.find('.preview').exists()).toBe(true);
    expect(button('Move 5 items').attributes('disabled')).toBeUndefined();
  });

  it('deletes the items too only after the category name is typed', async () => {
    await open({ count: 1 });
    await wrapper.findAll('input[type="radio"]')[1].setValue(true);
    const remove = button('Delete category and items');
    expect(remove.attributes('disabled')).toBeDefined();
    await wrapper.get('[aria-label="Type the category name"]').setValue('Old');
    await remove.trigger('click');
    await flushPromises();
    expect(categoriesService.delete).toHaveBeenCalledWith('c1', true);
    expect(toastTexts(wrapper)).toContain('Deleted Old: 1 item and 2 fields.');
    expect(wrapper.findComponent(MoveCategoryModal).emitted('done')).toHaveLength(1);
  });

  it('only offers deleting when there is no other category, and shows server errors', async () => {
    await open({ categories: [category] });
    expect(wrapper.findAll('input[type="radio"]')[0].attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('Type the category name');
    categoriesService.delete.mockRejectedValueOnce({ response: { data: { error: 'Nope' } } });
    await wrapper.get('[aria-label="Type the category name"]').setValue('Old');
    await button('Delete category and items').trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toContain('Nope');
  });

  it('reports a failed preview or move', async () => {
    categoriesService.movePreview.mockRejectedValueOnce({ response: { data: { error: 'Bad mapping' } } });
    await open();
    expect(toastTexts(wrapper)).toContain('Bad mapping');
    expect(button('Move 5 items').attributes('disabled')).toBeDefined();
    categoriesService.getFields.mockRejectedValueOnce(new Error('down'));
    await wrapper.get('select[aria-label="Move items to"]').setValue('c2');
    categoriesService.movePreview.mockResolvedValue({ data: { entries: 5, target: 'New', dropped: [], new_options: [] } });
    await wrapper.get('[aria-label="Where Size goes"]').setValue('');
    await flushPromises();
    categoriesService.move.mockRejectedValueOnce({ response: { data: { error: 'Move failed' } } });
    await button('Move 5 items').trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toContain('Move failed');
  });
});

describe('FieldMigrateModal', () => {
  const field = f('x', 'Expires', 'expiry');
  const siblings = [field, f('y', 'Remarks', 'text'), f('z', 'Weight', 'integer')];
  let wrapper;
  const open = async (props = {}) => {
    wrapper = mount(FieldMigrateModal, { props: { field, siblings, count: 2, ...props } });
    await flushPromises();
  };
  const run = () => wrapper.findAll('button').find((item) => item.text().includes('delete field') || item.text().includes('Delete field'));

  beforeEach(() => {
    vi.clearAllMocks();
    fieldsService.migrateDelete.mockResolvedValue({ data: {} });
    fieldsService.remove.mockResolvedValue({ data: {} });
  });

  it('moves the values into the notes by default', async () => {
    await open();
    expect(wrapper.text()).toContain('2 items have a value');
    await run().trigger('click');
    await flushPromises();
    expect(fieldsService.migrateDelete).toHaveBeenCalledWith('x', { to_notes: true });
    expect(wrapper.emitted('done')).toHaveLength(1);
  });

  it('moves them into another compatible field, written as text', async () => {
    await open();
    await wrapper.findAll('input[type="radio"]')[1].setValue(true);
    expect([...wrapper.get('select').findAll('option')].map((option) => option.text())).toEqual(['Remarks (text)']);
    expect(wrapper.text()).toContain('written as text');
    await run().trigger('click');
    await flushPromises();
    expect(fieldsService.migrateDelete).toHaveBeenCalledWith('x', { target_field_id: 'y' });
  });

  it('can delete the values, and has no field choice when nothing fits', async () => {
    await open({ siblings: [field, f('z', 'Weight', 'integer')] });
    expect(wrapper.findAll('input[type="radio"]')[1].attributes('disabled')).toBeDefined();
    await wrapper.findAll('input[type="radio"]')[2].setValue(true);
    await run().trigger('click');
    await flushPromises();
    expect(fieldsService.remove).toHaveBeenCalledWith('x', true);
  });

  it('keeps the dialog open and tells why when it fails', async () => {
    fieldsService.migrateDelete.mockRejectedValueOnce(new Error('down'));
    wrapper = mountWithHost(FieldMigrateModal, { field, siblings, count: 1 });
    await flushPromises();
    await wrapper.findAll('button').find((item) => item.text().includes('delete field')).trigger('click');
    await flushPromises();
    expect(toastTexts(wrapper)).toContain('down');
  });
});
