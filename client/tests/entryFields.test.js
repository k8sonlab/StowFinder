import { describe, expect, it } from 'vitest';
import {
  blankValues, cardParts, columnsForFields, sortOptions, daysUntil, entryName, expiryStatus, fieldSortKey, sortCompare, sortEntries, valuesFromEntry, valuesPayload
} from '../src/config/entryFields.js';

const field = (key, type, extra = {}) => ({ id: `f-${key}`, key, label: key.toUpperCase(), type, is_important: false, ...extra });
const NOW = new Date(2026, 11, 21, 15, 30);

describe('expiry dates', () => {
  it('counts the days from today, ignoring the time of day', () => {
    expect(daysUntil('2026-12-21', NOW)).toBe(0);
    expect(daysUntil('2026-12-22', NOW)).toBe(1);
    expect(daysUntil('2026-12-01', NOW)).toBe(-20);
    expect(daysUntil('2027-12-21', NOW)).toBe(365);
  });

  it('gives no days for a missing or malformed date', () => {
    for (const value of [null, undefined, '', 'soon', '2026-13', 20261221]) expect(daysUntil(value, NOW)).toBeNull();
  });

  it('is red at or below the red threshold and yellow at or below the yellow one', () => {
    const expiry = field('e', 'expiry', { yellow_days: 90, red_days: 0 });
    expect(expiryStatus(expiry, '2026-12-20', NOW)).toBe('expired');
    expect(expiryStatus(expiry, '2026-12-21', NOW)).toBe('expired');
    expect(expiryStatus(expiry, '2026-12-22', NOW)).toBe('expiring-soon');
    expect(expiryStatus(expiry, '2027-03-21', NOW)).toBe('expiring-soon');
    expect(expiryStatus(expiry, '2027-03-22', NOW)).toBe('');
    expect(expiryStatus(expiry, null, NOW)).toBe('');
  });

  it('uses only the thresholds the field has', () => {
    expect(expiryStatus(field('e', 'expiry', { yellow_days: 30, red_days: null }), '2026-12-01', NOW)).toBe('expiring-soon');
    expect(expiryStatus(field('e', 'expiry', { yellow_days: null, red_days: 10 }), '2026-12-25', NOW)).toBe('expired');
    expect(expiryStatus(field('e', 'expiry', {}), '2020-01-01', NOW)).toBe('');
  });
});

describe('columns', () => {
  const fields = [field('size', 'dropdown', { is_important: true }), field('on', 'boolean'), field('mah', 'integer'), field('when', 'expiry', { red_days: 0 })];
  const columns = columnsForFields(fields);
  const entry = { values: { size: 'M3', on: true, mah: 0, when: '2999-02-03' } };

  it('has one column per field, in order, with its label', () => {
    expect(columns.map((column) => [column.key, column.label])).toEqual([['field:size', 'SIZE'], ['field:on', 'ON'], ['field:mah', 'MAH'], ['field:when', 'WHEN']]);
    expect(columns[0].cellClass).toContain('important');
    expect(columns[1].cellClass).not.toContain('important');
  });

  it('shows text, dots, numbers (zero included) and dates', () => {
    expect(columns.map((column) => column.value(entry))).toEqual(['M3', '🟢', '0', 'Feb 3, 2999']);
    expect(columns.map((column) => column.value({ values: {} }))).toEqual(['-', '-', '-', '-']);
    expect(columns[1].value({ values: { on: false } })).toBe('⚪');
    expect(columns.map((column) => column.value({}))).toEqual(['-', '-', '-', '-']);
  });

  it('sorts text without case, numbers as numbers, true/false and dates', () => {
    expect(columns[0].sort({ values: { size: 'M3' } })).toBe('m3');
    expect(columns[1].sort(entry)).toBe(1);
    expect(columns[2].sort({ values: { mah: '12' } })).toBe(12);
    expect(columns[3].sort(entry)).toBe('2999-02-03');
    expect(columns[3].sort({ values: {} })).toBe('');
    expect(columns[2].sort({})).toBe(0);
  });

  it('colours only expiry columns', () => {
    expect(columns[0].statusClass).toBeUndefined();
    expect(columns[3].statusClass({ values: { when: '2000-01-01' } })).toBe('expired');
  });
});

describe('sorting entries', () => {
  const columns = columnsForFields([field('size', 'text')]);
  const entries = [
    { id: 'a', quantity: 5, storage_id: 'S2', values: { size: 'M10' } },
    { id: 'b', quantity: 20, storage_id: null, box_name: 'Drawer', values: { size: 'M3' } },
    { id: 'c', quantity: 1, storage_id: 'S1', values: { size: 'M2' } }
  ];
  const ids = (sorted) => sorted.map((entry) => entry.id);

  it('sorts by a field with numbers in mind, by quantity, and by container', () => {
    expect(ids(sortEntries(entries, columns, fieldSortKey('size'), 'asc'))).toEqual(['c', 'b', 'a']);
    expect(ids(sortEntries(entries, columns, fieldSortKey('size'), 'desc'))).toEqual(['a', 'b', 'c']);
    expect(ids(sortEntries(entries, columns, 'quantity', 'asc'))).toEqual(['c', 'a', 'b']);
    expect(ids(sortEntries(entries, columns, 'storage', 'asc'))).toEqual(['b', 'c', 'a']);
  });

  it('does not mix up fields called quantity or storage with the built-in columns', () => {
    const custom = columnsForFields([field('quantity', 'integer'), field('storage', 'text')]);
    expect(custom.map((column) => column.key)).toEqual(['field:quantity', 'field:storage']);
    const rows = [
      { id: 'x', quantity: 1, values: { quantity: 9, storage: 'a' } },
      { id: 'y', quantity: 2, values: { quantity: 1, storage: 'b' } }
    ];
    expect(ids(sortEntries(rows, custom, 'quantity', 'desc'))).toEqual(['y', 'x']);
    expect(ids(sortEntries(rows, custom, 'field:quantity', 'asc'))).toEqual(['y', 'x']);
  });

  it('keeps the given order for an unknown key and never changes the original list', () => {
    expect(ids(sortEntries(entries, columns, 'nothing', 'asc'))).toEqual(['a', 'b', 'c']);
    sortEntries(entries, columns, 'size', 'asc');
    expect(ids(entries)).toEqual(['a', 'b', 'c']);
  });

  it('compares mixed values without failing', () => {
    expect(sortCompare(1, 2)).toBe(-1);
    expect(sortCompare(2, 1)).toBe(1);
    expect(sortCompare(2, 2)).toBe(0);
  });
});

describe('form values', () => {
  const fields = [field('name', 'text'), field('on', 'boolean'), field('mah', 'integer'), field('size', 'dropdown'), field('when', 'expiry')];

  it('starts blank, with false for true/false fields', () => {
    expect(blankValues(fields)).toEqual({ name: '', on: false, mah: '', size: '', when: '' });
  });

  it('takes an entry’s values, filling the empty ones', () => {
    expect(valuesFromEntry(fields, { values: { name: 'x', on: true, mah: 0, size: null } })).toEqual({ name: 'x', on: true, mah: 0, size: '', when: '' });
    expect(valuesFromEntry(fields, null)).toEqual(blankValues(fields));
  });

  it('sends empty values as null so they clear the field, and trims text', () => {
    expect(valuesPayload(fields, { name: '  hi  ', on: 1, mah: '', size: null, when: '2030-01-02' }))
      .toEqual({ name: 'hi', on: true, mah: null, size: null, when: '2030-01-02' });
    expect(valuesPayload(fields, { mah: 0 }).mah).toBe(0);
  });

  it('names an entry by its display name, else its category', () => {
    expect(entryName({ display_name: 'M3 screw', category_name: 'Screws' })).toBe('M3 screw');
    expect(entryName({ category_name: 'Screws' })).toBe('Screws');
    expect(entryName({})).toBe('item');
  });
});

describe('sortOptions', () => {
  it('lists dropdown values alphabetically, ignoring case, without changing the original', () => {
    const options = [{ value: 'zinc' }, { value: 'Black' }, { value: 'alu' }, { value: 'M10' }, { value: 'M2' }];
    expect(sortOptions(options).map((option) => option.value)).toEqual(['alu', 'Black', 'M2', 'M10', 'zinc']);
    expect(options[0].value).toBe('zinc');
    expect(sortOptions(undefined)).toEqual([]);
  });
});

describe('cardParts', () => {
  const name = field('name', 'text', { is_core: true, is_important: true });
  const type = field('type', 'text', { is_important: true });
  const length = field('length', 'text', { is_important: true });
  const color = field('color', 'text');
  const flanged = field('flanged', 'boolean', { is_important: true });
  const expires = field('expires', 'expiry', { is_important: true, yellow_days: 30, red_days: 0 });
  const fields = [name, type, length, color, flanged, expires];
  const entry = (values) => ({ values });

  it('uses the Name as the title and the other filled important fields as the summary', () => {
    const parts = cardParts(fields, entry({ name: 'USB-C', type: 'Lightning', length: '1 m', color: 'White', flanged: true, expires: '2020-01-01' }));
    expect(parts.title).toBe('USB-C');
    expect(parts.summary.map((part) => part.text)).toEqual(['Lightning', '1 m', 'FLANGED', 'Jan 1, 2020']);
    expect(parts.summary[3].status).toBe('expired');
    expect(parts.details).toEqual([{ key: 'color', label: 'COLOR', text: 'White', status: '' }]);
  });

  it('falls back to the first important field when the Name is empty or hidden', () => {
    expect(cardParts(fields, entry({ name: null, type: 'HDMI', length: '2 m' })).title).toBe('HDMI');
    expect(cardParts([{ ...name, is_hidden: true }, type, length], entry({ name: 'Hidden', type: 'HDMI' })).title).toBe('HDMI');
  });

  it('falls back to any filled field, and to no title when nothing is filled', () => {
    expect(cardParts(fields, entry({ color: 'Red' })).title).toBe('Red');
    const empty = cardParts(fields, entry({ flanged: false }));
    expect(empty).toEqual({ title: '', summary: [], details: [] });
    expect(cardParts(fields, undefined).title).toBe('');
  });

  it('lets the chosen card title win, but never a date or yes/no field', () => {
    const chosen = fields.map((item) => (item.key === 'color' ? { ...item, is_card_title: true } : item));
    const parts = cardParts(chosen, entry({ name: 'USB-C', color: 'White', type: 'Lightning' }));
    expect(parts.title).toBe('White');
    expect(parts.summary.map((part) => part.text)).toEqual(['USB-C', 'Lightning']);
    const wrong = fields.map((item) => (item.key === 'flanged' ? { ...item, is_card_title: true } : item));
    expect(cardParts(wrong, entry({ name: 'USB-C', flanged: true })).title).toBe('USB-C');
    // A chosen title with no value falls back too
    expect(cardParts(chosen, entry({ name: 'USB-C' })).title).toBe('USB-C');
  });

  it('joins several card title fields in field order, skipping the empty ones', () => {
    const size = field('size', 'text');
    const len = field('len', 'text');
    const screws = [{ ...size, is_card_title: true }, { ...len, is_card_title: true }, field('head', 'text', { is_important: true })];
    expect(cardParts(screws, entry({ size: 'M2', len: '10', head: 'Pan' }))).toEqual({
      title: 'M2 - 10', summary: [{ key: 'head', label: 'HEAD', text: 'Pan', status: '' }], details: []
    });
    expect(cardParts(screws, entry({ size: 'M2', len: '12' })).title).toBe('M2 - 12');
    expect(cardParts(screws, entry({ len: '12' })).title).toBe('12');
    // Reordering the fields reorders the title
    expect(cardParts([screws[1], screws[0]], entry({ size: 'M2', len: '10' })).title).toBe('10 - M2');
  });

  it('shows true/false fields as Yes in the details', () => {
    const plain = [name, field('flanged', 'boolean')];
    expect(cardParts(plain, entry({ name: 'W', flanged: true })).details[0].text).toBe('Yes');
  });
});
