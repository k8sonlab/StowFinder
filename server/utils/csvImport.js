import { query, queryOne, isPostgresDB } from '../db.js';
import { ApiError, CategoryField, Entry, isValidId, toStoredValue } from '../models/customCategories.js';

// CSV import, step 1: read a file and check it against a category without saving anything.

export const MAX_CSV_ROWS = 5000;
export const MAX_CSV_CHARS = 5 * 1024 * 1024;

// Splits CSV text into rows of cells. Handles a BOM, quoted cells ("" is a quote), line breaks inside quotes and a
// comma, semicolon or tab separator (taken from the first line). Fully blank lines are skipped.
export function parseCsv(text) {
  if (typeof text !== 'string') throw new Error('CSV text is required');
  const source = text.replace(/^\uFEFF/, '');
  const firstLine = source.split(/\r?\n/, 1)[0];
  const count = (char) => (firstLine.match(new RegExp(`\\${char}`, 'g')) || []).length;
  const delimiter = [',', ';', '\t'].reduce((best, char) => (count(char) > count(best) ? char : best), ',');

  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let wasQuoted = false;
  const endCell = () => { row.push(cell); cell = ''; wasQuoted = false; };
  const endRow = () => {
    endCell();
    if (row.some((value) => value.trim() !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === '' && !wasQuoted) { quoted = true; wasQuoted = true; }
    else if (char === delimiter) endCell();
    else if (char === '\n') endRow();
    else if (char === '\r') { if (source[i + 1] !== '\n') endRow(); }
    else cell += char;
  }
  if (quoted) throw new Error('The file has a quoted cell that is never closed');
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}

const normalize = (value) => String(value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// One target per column: { to: 'field', key } | { to: 'quantity' | 'notes' | 'container' | 'ignore' }.
// Columns are matched by header (field label or key, "quantity", "notes", "container"); a target is used once.
export function suggestMapping(headers, fields) {
  const used = new Set();
  return headers.map((header) => {
    const name = normalize(header);
    let target = { to: 'ignore' };
    if (name === 'quantity' || name === 'qty') target = { to: 'quantity' };
    else if (name === 'notes' || name === 'note') target = { to: 'notes' };
    else if (name === 'container' || name === 'container id') target = { to: 'container' };
    else {
      const field = fields.find((item) => normalize(item.label) === name || normalize(item.key) === name);
      if (field) target = { to: 'field', key: field.key };
    }
    const id = target.to === 'field' ? `field:${target.key}` : target.to;
    if (target.to !== 'ignore' && used.has(id)) return { to: 'ignore' };
    used.add(id);
    return target;
  });
}

const TRUE_WORDS = new Set(['true', 'yes', 'y', '1']);
const FALSE_WORDS = new Set(['false', 'no', 'n', '0']);

// Turns the text of one cell into what toStoredValue expects for the field's type
function cellValue(field, raw) {
  const text = String(raw ?? '').trim();
  if (text === '') return '';
  if (field.type === 'boolean') {
    const word = text.toLowerCase();
    if (TRUE_WORDS.has(word)) return true;
    if (FALSE_WORDS.has(word)) return false;
    return text;
  }
  if (field.type === 'decimal' || field.type === 'integer') return text.replace(/\s/g, '').replace(',', '.');
  return text;
}

// Checks every row and reports what would be created. Nothing is written.
//   mapping: array like suggestMapping's, one entry per column
//   containerId: one container for the whole file (or null)
//   containers: [{ id, box_name }] used when a column maps to "container"
// Returns { rows: [{ row, errors, values, quantity, notes, container_id }], new_options: [{ key, value, rows }],
//           valid, invalid }. Dropdown values that are not defined yet are reported in new_options (not as errors) so
// the caller can add them or skip those rows.
export function previewRows({ fields, rows, mapping, containerId = null, containers = [] }) {
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const byContainer = new Map();
  for (const container of containers) {
    byContainer.set(String(container.id).toLowerCase(), container);
    const name = String(container.box_name ?? '').trim().toLowerCase();
    if (name) byContainer.set(name, byContainer.has(name) ? null : container);
  }
  const missingOptions = new Map();
  const results = rows.map((cells, index) => {
    const result = { row: index + 2, errors: [], values: {}, quantity: 0, notes: '', container_id: containerId };
    mapping.forEach((target, column) => {
      const raw = cells[column] ?? '';
      if (target.to === 'ignore') return;
      if (target.to === 'quantity') {
        if (raw.trim() === '') return;
        const number = Number(raw.trim());
        if (!Number.isInteger(number) || number < 0 || number > 2147483647) result.errors.push('Quantity must be a whole number');
        else result.quantity = number;
      } else if (target.to === 'notes') {
        result.notes = raw.trim();
      } else if (target.to === 'container') {
        const wanted = raw.trim().toLowerCase();
        if (!wanted) return;
        const container = byContainer.get(wanted);
        if (container === null) result.errors.push(`Container "${raw.trim()}" matches several containers; use its ID`);
        else if (!container) result.errors.push(`Container "${raw.trim()}" was not found`);
        else result.container_id = container.id;
      } else {
        const field = byKey.get(target.key);
        if (!field) return;
        const value = cellValue(field, raw);
        if (field.type === 'dropdown' && value !== '' && !field.options.some((option) => option.value === value)) {
          const key = `${field.key}\u0000${value}`;
          if (!missingOptions.has(key)) missingOptions.set(key, { key: field.key, value, rows: [] });
          missingOptions.get(key).rows.push(result.row);
          result.values[field.key] = value;
          return;
        }
        try {
          const stored = toStoredValue(field, value);
          if (stored) result.values[field.key] = value;
        } catch (error) {
          result.errors.push(error.message);
        }
      }
    });
    for (const field of fields.filter((item) => item.is_required)) {
      if (result.values[field.key] === undefined) result.errors.push(`${field.label} is required`);
    }
    return result;
  });
  const invalid = results.filter((result) => result.errors.length > 0).length;
  return { rows: results, new_options: [...missingOptions.values()], valid: results.length - invalid, invalid };
}

const ph = () => (isPostgresDB() ? '$1' : '?');

// Reads body.csv for the category and checks it. body.mapping (optional) has one target per column; without it the
// columns are matched by header. body.container_id puts every row into one container. Nothing is written.
export async function previewCsvImport(categoryId, body = {}) {
  const category = isValidId(categoryId) ? await queryOne(`SELECT id, name FROM categories WHERE id = ${ph()}`, [categoryId]) : null;
  if (!category) throw new ApiError('Category not found', 404);
  if (typeof body.csv !== 'string' || body.csv.trim() === '') throw new ApiError('csv is required', 400);
  if (body.csv.length > MAX_CSV_CHARS) throw new ApiError('The file is too large (5 MB at most)', 413);
  let table;
  try {
    table = parseCsv(body.csv);
  } catch (error) {
    throw new ApiError(error.message, 400);
  }
  if (table.length < 2) throw new ApiError('The file needs a header row and at least one data row', 400);
  const [headers, ...rows] = table;
  if (rows.length > MAX_CSV_ROWS) throw new ApiError(`The file has ${rows.length} rows; ${MAX_CSV_ROWS} at most`, 400);

  const fields = await CategoryField.listForCategory(categoryId);
  const mapping = body.mapping === undefined ? suggestMapping(headers, fields) : body.mapping;
  if (!Array.isArray(mapping) || mapping.length !== headers.length) {
    throw new ApiError('mapping needs one entry per column', 400);
  }
  const targets = new Set(['ignore', 'quantity', 'notes', 'container']);
  const seen = new Set();
  for (const target of mapping) {
    const valid = target && (targets.has(target.to) || (target.to === 'field' && fields.some((field) => field.key === target.key)));
    if (!valid) throw new ApiError('mapping has an unknown target', 400);
    const id = target.to === 'field' ? `field:${target.key}` : target.to;
    if (id !== 'ignore' && seen.has(id)) throw new ApiError('Two columns are mapped to the same target', 400);
    seen.add(id);
  }

  let containerId = null;
  if (body.container_id !== undefined && body.container_id !== null && body.container_id !== '') {
    const found = isValidId(body.container_id) ? await queryOne(`SELECT id FROM containers WHERE id = ${ph()}`, [body.container_id]) : null;
    if (!found) throw new ApiError('Container not found', 400);
    containerId = found.id;
  }
  const containers = mapping.some((target) => target.to === 'container') ? await query('SELECT id, box_name FROM containers') : [];
  return { headers, mapping, ...previewRows({ fields, rows, mapping, containerId, containers }) };
}

// Imports body.csv into the category: the same checks as the preview, then every row is saved in one transaction.
//   on_new_option: 'add' | 'skip'  what to do with dropdown values that do not exist yet (required when there are any)
//   on_error: 'stop' (default) | 'skip'  with 'stop', one bad row means nothing is imported
// Returns { created, skipped }.
export async function commitCsvImport(categoryId, body = {}) {
  const preview = await previewCsvImport(categoryId, body);
  const onError = body.on_error ?? 'stop';
  const onNew = body.on_new_option;
  if (!['stop', 'skip'].includes(onError)) throw new ApiError("on_error must be 'stop' or 'skip'", 400);
  if (onNew !== undefined && !['add', 'skip'].includes(onNew)) throw new ApiError("on_new_option must be 'add' or 'skip'", 400);
  if (preview.new_options.length > 0 && onNew === undefined) {
    throw new ApiError("Some dropdown values do not exist yet: set on_new_option to 'add' or 'skip'", 400, { new_options: preview.new_options });
  }

  const skipped = new Set();
  if (onNew === 'skip') for (const option of preview.new_options) option.rows.forEach((row) => skipped.add(row));
  const failed = preview.rows.filter((row) => row.errors.length > 0);
  if (failed.length > 0 && onError === 'stop') {
    throw new ApiError(`${failed.length} row(s) have errors; nothing was imported`, 400, { errors: failed.map((row) => ({ row: row.row, errors: row.errors })) });
  }
  failed.forEach((row) => skipped.add(row.row));

  const rows = preview.rows.filter((row) => !skipped.has(row.row));
  if (rows.length === 0) throw new ApiError('There are no rows to import', 400);
  const newOptions = onNew === 'add' ? preview.new_options.map(({ key, value }) => ({ key, value })) : [];
  const { created } = await Entry.importRows(categoryId, rows, newOptions);
  return { created, skipped: skipped.size };
}
