
// Everything the screens know about a category comes from its field definitions:
// the table columns, the form inputs and the values sent to the server.
//   field   { id, key, label, type, is_important, yellow_days, red_days, options: [{ value }] }
//   entry   { id, quantity, notes, container_id, storage_id, box_name, display_name, values: { [key]: value } }

const DAY_MS = 86400000;

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

// Days from today to a YYYY-MM-DD date (negative once it has passed), or null for no usable date
export function daysUntil(value, now = new Date()) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const target = Date.UTC(year, month - 1, day);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target - today) / DAY_MS);
}

// 'expired' (red), 'expiring-soon' (yellow) or '' by the field's own thresholds: red at or below red_days, yellow at or below yellow_days
export function expiryStatus(field, value, now = new Date()) {
  const days = daysUntil(value, now);
  if (days === null) return '';
  if (field.red_days !== null && field.red_days !== undefined && days <= field.red_days) return 'expired';
  if (field.yellow_days !== null && field.yellow_days !== undefined && days <= field.yellow_days) return 'expiring-soon';
  return '';
}

// A YYYY-MM-DD date shown as that calendar day, whatever the time zone (a UTC midnight would show the day before in the west)
function formatDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  if (!match) return String(value);
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

// Sort identifiers of the field columns, so a field called "quantity" or "storage" cannot take over the fixed columns
export const fieldSortKey = (key) => `field:${key}`;

const isEmpty = (value) => value === null || value === undefined || value === '';

function cellText(field, value) {
  if (isEmpty(value)) return '-';
  switch (field.type) {
    case 'boolean': return value ? '🟢' : '⚪';
    case 'expiry': return formatDay(value);
    default: return String(value);
  }
}

function sortValue(field, value) {
  switch (field.type) {
    case 'boolean': return value ? 1 : 0;
    case 'integer':
    case 'decimal': return Number(value) || 0;
    case 'expiry': return isEmpty(value) ? '' : String(value);
    default: return String(value ?? '').toLowerCase();
  }
}

// The fields shown in forms and in the table: the Name field can be hidden for a category
export const visibleFields = (fields) => (fields || []).filter((field) => !field.is_hidden);

// One table column per field. `value`/`sort` read from the entry's values, `statusClass` colours expiry dates,
// and an important field gets the `important` class (the blue text)
export function columnsForFields(fields) {
  return fields.map((field) => ({
    key: fieldSortKey(field.key),
    label: field.label,
    cellClass: ['field-cell', `type-${field.type}`, field.type === 'expiry' ? 'expiration-date' : '', field.is_important ? 'important' : ''].filter(Boolean).join(' '),
    value: (entry) => cellText(field, entry.values?.[field.key]),
    sort: (entry) => sortValue(field, entry.values?.[field.key]),
    statusClass: field.type === 'expiry' ? (entry) => expiryStatus(field, entry.values?.[field.key]) : undefined
  }));
}

// What a phone card shows for an entry. The title is the field(s) chosen as the card title (several are joined with " - " in field order), else the Name, else the
// first important field with a value, else any field with a value; empty values are never shown.
//   title    text of the title ('' when nothing is filled in)
//   summary  the other important fields that have a value: [{ key, label, text, status }]
//   details  the remaining fields with a value, shown when the card is opened
export function cardParts(fields, entry) {
  const shown = visibleFields(fields);
  const valueOf = (field) => entry?.values?.[field.key];
  const filled = (field) => !isEmpty(valueOf(field)) && !(field.type === 'boolean' && !valueOf(field));
  const textual = (field) => !['boolean', 'expiry'].includes(field.type);
  // Several fields can be marked as the title: they are joined in field order, e.g. "M2 - 10"
  const chosen = shown.filter((field) => field.is_card_title && textual(field) && filled(field));
  const titleFields = chosen.length > 0 ? chosen : [
    shown.find((field) => field.is_core && filled(field))
    ?? shown.find((field) => field.is_important && textual(field) && filled(field))
    ?? shown.find((field) => textual(field) && filled(field))
  ].filter(Boolean);
  const part = (field, inSummary) => ({
    key: field.key,
    label: field.label,
    text: field.type === 'boolean' ? (inSummary ? field.label : 'Yes') : cellText(field, valueOf(field)),
    status: field.type === 'expiry' ? expiryStatus(field, valueOf(field)) : ''
  });
  const rest = shown.filter((field) => !titleFields.includes(field) && filled(field));
  return {
    title: titleFields.map((field) => cellText(field, valueOf(field))).join(' - '),
    summary: rest.filter((field) => field.is_important).map((field) => part(field, true)),
    details: rest.filter((field) => !field.is_important).map((field) => part(field, false))
  };
}

export const sortCompare = (left, right) => {
  if (typeof left === 'string' && typeof right === 'string') return collator.compare(left, right);
  return left < right ? -1 : left > right ? 1 : 0;
};

// A blank form: false for true/false fields so they always send a value, empty for the rest
export function blankValues(fields) {
  const values = {};
  for (const field of fields) values[field.key] = field.type === 'boolean' ? false : '';
  return values;
}

// An entry's values in the shape the form edits (numbers stay numbers, empty becomes '')
export function valuesFromEntry(fields, entry) {
  const values = {};
  for (const field of fields) {
    const value = entry?.values?.[field.key];
    values[field.key] = field.type === 'boolean' ? Boolean(value) : (value ?? '');
  }
  return values;
}

// What the server expects: an empty text or number is sent as null so it clears the field
export function valuesPayload(fields, values) {
  const payload = {};
  for (const field of fields) {
    const value = values[field.key];
    if (field.type === 'boolean') payload[field.key] = Boolean(value);
    else if (isEmpty(value)) payload[field.key] = null;
    else payload[field.key] = typeof value === 'string' ? value.trim() : value;
  }
  return payload;
}

// The name shown for an entry in messages and aria labels
export const entryName = (entry) => entry.display_name || entry.category_name || 'item';

// Returns a sorted copy; an unknown sort key leaves the order the server gave
export function sortEntries(entries, columns, sortKey, order) {
  const storage = { key: 'storage', sort: (entry) => String(entry.storage_id || entry.box_name || '').toLowerCase() };
  const quantity = { key: 'quantity', sort: (entry) => Number(entry.quantity) || 0 };
  const column = [...columns, storage, quantity].find((candidate) => candidate.key === sortKey);
  const sorted = [...entries];
  if (!column) return sorted;
  const direction = order === 'asc' ? 1 : -1;
  return sorted.sort((a, b) => direction * sortCompare(column.sort(a), column.sort(b)));
}

// Dropdown values are always listed alphabetically, ignoring case
export const sortOptions = (options) => [...(options || [])].sort((a, b) => String(a.value).localeCompare(String(b.value), undefined, { sensitivity: 'base', numeric: true }));
