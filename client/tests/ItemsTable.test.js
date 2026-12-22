import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import ItemsTable from '../src/components/ItemsTable.vue';

vi.mock('../src/services/api.js', () => ({
  entriesService: { updateQuantity: vi.fn() }
}));

enableAutoUnmount(afterEach);

const field = (key, label, type = 'text', extra = {}) => ({ id: `f-${key}`, key, label, type, is_important: false, options: [], ...extra });
const FIELDS = [
  field('size', 'Size', 'dropdown', { is_important: true }), field('color', 'Color', 'dropdown'),
  field('mah', 'Capacity', 'integer'), field('rechargeable', 'Rechargeable', 'boolean'),
  field('expires', 'Expires', 'expiry', { yellow_days: 90, red_days: 0 })
];

const screw = (index, extra = {}) => ({
  id: `s${index}`, category_id: 'c1', category_name: 'Screws', display_name: `M${index}`, quantity: index,
  storage_id: `S1-B${index}`, box_name: null, notes: '', container_id: null,
  values: { size: `M${String(index).padStart(2, '0')}`, color: null, mah: null, rechargeable: false, expires: null, ...(extra.values || {}) },
  ...Object.fromEntries(Object.entries(extra).filter(([key]) => key !== 'values'))
});
const many = (count) => Array.from({ length: count }, (_, index) => screw(index + 1));

function mountTable(props = {}) {
  return mount(ItemsTable, { props: { items: many(3), categoryId: 'c1', fields: FIELDS, modelValue: 1, ...props } });
}
const headers = (wrapper) => wrapper.findAll('thead th').map((th) => th.text().replace(/[↑↓]/g, '').replace(/\s+/g, ' ').trim());
const activeHeader = (wrapper) => wrapper.get('th.active').text().replace(/\s+/g, ' ').trim();
const column = (wrapper, label) => wrapper.findAll(`td[data-label="${label}"]`).map((td) => td.text());
const pageNumbers = (wrapper) => wrapper.findAll('.page-number').map((button) => button.text());
const headerOf = (wrapper, label) => wrapper.findAll('th.sortable').find((th) => th.text().startsWith(label));

beforeEach(() => vi.clearAllMocks());

describe('layout', () => {
  it('shows one column per field, then Container, Qty, Notes and Actions', () => {
    expect(headers(mountTable())).toEqual(['Size', 'Color', 'Capacity', 'Rechargeable', 'Expires', 'Container', 'Qty', 'Notes', 'Actions']);
    expect(headers(mountTable({ fields: [field('name', 'Name')] }))).toEqual(['Name', 'Container', 'Qty', 'Notes', 'Actions']);
  });

  it('leaves a hidden Name field out of the columns and sorts by the first one that is shown', () => {
    const hidden = field('name', 'Name', 'text', { is_important: true, is_hidden: true });
    const wrapper = mountTable({ fields: [hidden, field('size', 'Size'), field('color', 'Color')] });
    expect(headers(wrapper)).toEqual(['Size', 'Color', 'Container', 'Qty', 'Notes', 'Actions']);
    expect(wrapper.find('th.active').text()).toContain('Size');
  });

  it('shows one cell per header in every row', () => {
    const wrapper = mountTable();
    for (const row of wrapper.findAll('tbody tr')) expect(row.findAll('td')).toHaveLength(headers(wrapper).length);
  });

  it('shows each type its own way: dashes for empty, dots for true/false, formatted dates', () => {
    const wrapper = mountTable({ items: [screw(1, { values: { color: 'Black', mah: 2000, rechargeable: true, expires: '2999-01-01' } }), screw(2)] });
    expect(column(wrapper, 'Color')).toEqual(['Black', '-']);
    expect(column(wrapper, 'Capacity')).toEqual(['2000', '-']);
    expect(column(wrapper, 'Rechargeable')).toEqual(['🟢', '⚪']);
    expect(column(wrapper, 'Expires')).toEqual(['Jan 1, 2999', '-']);
  });

  it('marks the important fields', () => {
    const wrapper = mountTable();
    expect(wrapper.get('td[data-label="Size"]').classes()).toContain('important');
    expect(wrapper.get('td[data-label="Color"]').classes()).not.toContain('important');
  });

  it('colours expiry dates by the field thresholds: red when expired, yellow when close', () => {
    const day = (offset) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    };
    const wrapper = mountTable({
      items: [-5, 30, 400].map((offset, index) => screw(index + 1, { values: { expires: day(offset) } })).concat(screw(4))
    });
    const cells = wrapper.findAll('td[data-label="Expires"]');
    expect(cells[0].classes()).toContain('expiration-date');
    expect(cells[0].classes()).toContain('expired');
    expect(cells[1].classes()).toContain('expiring-soon');
    expect(cells[2].classes()).not.toContain('expired');
    expect(cells[2].classes()).not.toContain('expiring-soon');
    expect(cells[3].classes()).toContain('empty');
  });

  it('links the container to its location photo only when there is one, and shows the name otherwise', () => {
    const wrapper = mountTable({ items: [screw(1, { storage_id: null, box_name: 'Drawer' })] });
    expect(column(wrapper, 'Container')).toEqual(['Drawer']);
  });
});

describe('sorting', () => {
  it('opens sorted by the first important field, else the first field, else the quantity', () => {
    expect(activeHeader(mountTable())).toBe('Size ↑');
    expect(activeHeader(mountTable({ fields: [field('a', 'A'), field('b', 'B')] }))).toBe('A ↑');
    expect(activeHeader(mountTable({ fields: [] }))).toBe('Qty ↑');
  });

  it('shows the default order straight away, then reverses on a click and flips back on the next', async () => {
    const wrapper = mountTable({ items: [screw(3), screw(1), screw(2)] });
    expect(column(wrapper, 'Size')).toEqual(['M01', 'M02', 'M03']);
    await headerOf(wrapper, 'Size').trigger('click');
    expect(activeHeader(wrapper)).toBe('Size ↓');
    expect(column(wrapper, 'Size')).toEqual(['M03', 'M02', 'M01']);
    await headerOf(wrapper, 'Size').trigger('click');
    expect(column(wrapper, 'Size')).toEqual(['M01', 'M02', 'M03']);
  });

  it('sorts by another column when it is clicked, starting ascending', async () => {
    const wrapper = mountTable({ items: ['Zinc', 'Black', 'Brass'].map((color, index) => screw(index + 1, { values: { color } })) });
    await headerOf(wrapper, 'Color').trigger('click');
    expect(activeHeader(wrapper)).toBe('Color ↑');
    expect(column(wrapper, 'Color')).toEqual(['Black', 'Brass', 'Zinc']);
  });

  it('sorts numbers as numbers, true/false by value and dates by date', async () => {
    const wrapper = mountTable({ items: [
      screw(1, { values: { mah: 100, rechargeable: true, expires: '2030-01-01' } }),
      screw(2, { values: { mah: 9, rechargeable: false, expires: '2029-01-01' } }),
      screw(3, { values: { mah: 20, rechargeable: true, expires: '2031-01-01' } })
    ] });
    await headerOf(wrapper, 'Capacity').trigger('click');
    expect(column(wrapper, 'Capacity')).toEqual(['9', '20', '100']);
    await headerOf(wrapper, 'Rechargeable').trigger('click');
    expect(column(wrapper, 'Rechargeable')[0]).toBe('⚪');
    await headerOf(wrapper, 'Expires').trigger('click');
    expect(column(wrapper, 'Expires')).toEqual(['Jan 1, 2029', 'Jan 1, 2030', 'Jan 1, 2031']);
  });

  it('sorts quantity as a number and the container by its code', async () => {
    const wrapper = mountTable({ items: [screw(1, { quantity: 100 }), screw(2, { quantity: 9 }), screw(3, { quantity: 20 })] });
    await headerOf(wrapper, 'Qty').trigger('click');
    expect(wrapper.findAll('td.quantity').map((td) => td.text())).toEqual(['9', '20', '100']);
    await headerOf(wrapper, 'Container').trigger('click');
    expect(column(wrapper, 'Container')).toEqual(['S1-B1', 'S1-B2', 'S1-B3']);
  });

  it('goes back to the first page whenever the sort changes', async () => {
    const wrapper = mountTable({ items: many(45), modelValue: 3 });
    await wrapper.findAll('th.sortable')[0].trigger('click');
    expect(wrapper.emitted('update:modelValue')).toEqual([[1]]);
  });

  it('returns to the default sort when another category is shown', async () => {
    const wrapper = mountTable({ items: [screw(3, { quantity: 1 }), screw(1, { quantity: 3 }), screw(2, { quantity: 2 })] });
    await headerOf(wrapper, 'Qty').trigger('click');
    expect(activeHeader(wrapper)).toBe('Qty ↑');
    await wrapper.setProps({ categoryId: 'c2' });
    expect(activeHeader(wrapper)).toBe('Size ↑');
    expect(column(wrapper, 'Size')).toEqual(['M01', 'M02', 'M03']);
  });

  it('orders text with numbers in mind (M3 before M10)', () => {
    const wrapper = mountTable({ items: ['M10', 'M3', 'M2'].map((size, index) => screw(index + 1, { values: { size } })) });
    expect(column(wrapper, 'Size')).toEqual(['M2', 'M3', 'M10']);
  });
});

describe('pagination', () => {
  it('shows 20 items per page and a button for each page', () => {
    const wrapper = mountTable({ items: many(45) });
    expect(wrapper.findAll('tbody tr')).toHaveLength(20);
    expect(pageNumbers(wrapper)).toEqual(['1', '2', '3']);
    expect(wrapper.get('.pagination-info').text()).toBe('Showing 1 - 20 of 45 items');
  });

  it('shows the requested page and its range', () => {
    const wrapper = mountTable({ items: many(45), modelValue: 3 });
    expect(wrapper.findAll('tbody tr')).toHaveLength(5);
    expect(wrapper.get('.pagination-info').text()).toBe('Showing 41 - 45 of 45 items');
  });

  it('asks for the next, previous and numbered pages, and disables the ends', async () => {
    const wrapper = mountTable({ items: many(45), modelValue: 2 });
    const [previous, next] = wrapper.findAll('.btn-pagination');
    await next.trigger('click');
    await previous.trigger('click');
    await wrapper.findAll('.page-number')[2].trigger('click');
    expect(wrapper.emitted('update:modelValue')).toEqual([[3], [1], [3]]);
    expect(mountTable({ items: many(45), modelValue: 1 }).findAll('.btn-pagination')[0].attributes('disabled')).toBeDefined();
    expect(mountTable({ items: many(45), modelValue: 3 }).findAll('.btn-pagination')[1].attributes('disabled')).toBeDefined();
  });

  it('moves back to the last page when deleting leaves the current page empty', async () => {
    const wrapper = mountTable({ items: many(41), modelValue: 3 });
    expect(wrapper.findAll('tbody tr')).toHaveLength(1);
    await wrapper.setProps({ items: many(40) });
    await nextTick();
    expect(wrapper.emitted('update:modelValue')).toEqual([[2]]);
  });

  it('has no pagination when there is nothing to show', () => {
    const wrapper = mountTable({ items: [] });
    expect(wrapper.find('.pagination').exists()).toBe(false);
    expect(wrapper.findAll('tbody tr')).toHaveLength(0);
  });
});

describe('row actions', () => {
  it('tells its parent which item to edit, delete or show notes for', async () => {
    const item = screw(1, { notes: 'hello' });
    const wrapper = mountTable({ items: [item] });
    await wrapper.get('button[title="Edit"]').trigger('click');
    await wrapper.get('button[title="Delete"]').trigger('click');
    await wrapper.get('.notes-btn').trigger('click');
    expect(wrapper.emitted('edit')).toEqual([[item]]);
    expect(wrapper.emitted('delete')).toEqual([[item]]);
    expect(wrapper.emitted('view-notes')).toEqual([[item]]);
  });

  it('gives the delete button a name that says what it deletes', () => {
    expect(mountTable({ items: [screw(1, { display_name: 'M3 x 10' })] }).get('button[title="Delete"]').attributes('aria-label')).toBe('Delete M3 x 10');
  });

  it('passes quantity changes from the inline editor up, with the item', async () => {
    const item = screw(1);
    const wrapper = mountTable({ items: [item] });
    wrapper.findComponent({ name: 'QuantityEditor' }).vm.$emit('updated', 42);
    expect(wrapper.emitted('quantity-updated')).toEqual([[item, 42]]);
  });
});

describe('search hints', () => {
  it('flags notes that contain the search text, ignoring case, and only then', async () => {
    const wrapper = mountTable({ items: [screw(1, { notes: 'Bought at the Fair' }), screw(2, { notes: 'other' }), screw(3)] });
    expect(wrapper.findAll('.badge-match')).toHaveLength(0);
    await wrapper.setProps({ searchQuery: 'fair' });
    expect(wrapper.findAll('tbody tr').map((row) => row.find('.badge-match').exists())).toEqual([true, false, false]);
  });

  it('flags notes matching any word, or a quoted phrase as a whole', async () => {
    const wrapper = mountTable({ items: [screw(1, { notes: 'Bought at the Fair' }), screw(2, { notes: 'other' })] });
    const flags = () => wrapper.findAll('tbody tr').map((row) => row.find('.badge-match').exists());
    await wrapper.setProps({ searchQuery: 'zzz fair' });
    expect(flags()).toEqual([true, false]);
    await wrapper.setProps({ searchQuery: '"at the" zzz' });
    expect(flags()).toEqual([true, false]);
    await wrapper.setProps({ searchQuery: '"the at"' });
    expect(flags()).toEqual([false, false]);
  });
});

describe('phone cards', () => {
  const NAMED = [field('name', 'Name', 'text', { is_core: true, is_important: true }), field('kind', 'Kind', 'text', { is_important: true }), field('note', 'Remark', 'text')];
  const cable = { id: 'c1', quantity: 3, storage_id: 'B12', notes: 'bag', values: { name: null, kind: 'USB-C', note: 'blue' } };

  it('shows the title, the summary and the container with the quantity, and hides empty values', () => {
    const wrapper = mountTable({ fields: NAMED, items: [cable, { ...cable, id: 'c2', values: { name: 'HDMI', kind: null, note: null } }] });
    const [first, second] = wrapper.findAll('.item-card');
    expect(first.get('.card-title').text()).toBe('USB-C');
    expect(first.find('.card-summary').exists()).toBe(false);
    expect(first.get('.card-place').text()).toContain('B12');
    expect(first.find('.card-details').exists()).toBe(false);
    expect(second.get('.card-title').text()).toBe('HDMI');
    const blank = mountTable({ fields: NAMED, items: [{ ...cable, values: {} }] });
    expect(blank.get('.card-empty').text()).toBe('No details yet');
    expect(blank.find('.card-title').exists()).toBe(false);
  });

  it('opens one card at a time with the rest of the item, notes and the edit and delete buttons', async () => {
    const wrapper = mountTable({ fields: NAMED, items: [{ ...cable, values: { name: 'Cable', kind: 'USB-C', note: 'blue' } }, { ...cable, id: 'c2' }] });
    const cards = ['c1', 'c2'].map((id) => wrapper.get(`[data-card-id="${id}"]`));
    await cards[0].get('.card-main').trigger('click');
    expect(cards[0].get('.card-details').text()).toContain('Remark: blue');
    expect(cards[0].get('.card-details').text()).toContain('bag');
    await cards[0].get('.card-actions button:first-child').trigger('click');
    await cards[0].get('.card-actions button:last-child').trigger('click');
    expect(wrapper.emitted('edit')[0][0].id).toBe('c1');
    expect(wrapper.emitted('delete')[0][0].id).toBe('c1');
    await cards[1].get('.card-main').trigger('click');
    expect(cards[0].find('.card-details').exists()).toBe(false);
    expect(cards[1].find('.card-details').exists()).toBe(true);
    await cards[1].get('.card-main').trigger('click');
    expect(cards[1].find('.card-details').exists()).toBe(false);
  });
});
