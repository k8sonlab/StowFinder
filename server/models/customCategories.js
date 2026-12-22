import { v4 as uuidv4 } from 'uuid';
import { query, queryOne, execReturning, execTransaction, isPostgresDB, withDatabaseLock } from '../db.js';
import { searchTerms } from '../utils/searchTerms.js';

// User-defined categories: field definitions, dropdown options and entries (the items) with their typed values.
// SQLite does not enforce foreign keys in this app, so every delete here removes the child rows itself.

export const FIELD_TYPES = ['text', 'dropdown', 'boolean', 'expiry', 'integer', 'decimal'];
const MAX_QUANTITY = 2147483647;

const NOW = () => (isPostgresDB() ? 'NOW()' : "datetime('now')");
const like = () => (isPostgresDB() ? 'ILIKE' : 'LIKE');

// Collects parameters and hands out the placeholder for each ($1, $2 ... on PostgreSQL, ? on SQLite)
function params() {
  const values = [];
  return {
    values,
    add(value) {
      values.push(value);
      return isPostgresDB() ? `$${values.length}` : '?';
    }
  };
}

// Definition changes (fields, options, category and box delete) and entry writes check the current state and then
// write. They run one at a time: first in this process (so waiting requests do not each hold a database connection),
// then under a lock shared by every server on the same PostgreSQL database, so a check can never go stale.
let queueTail = Promise.resolve();
export function withDefinitionLock(task) {
  const run = queueTail.then(() => withDatabaseLock(task));
  queueTail = run.catch(() => {});
  return run;
}

// An error the API reports as is, with the HTTP status that fits it
export class ApiError extends Error {
  constructor(message, status = 400, extra = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.extra = extra;
  }
}

const bad = (message) => new ApiError(message, 400);
const notFound = (message) => new ApiError(message, 404);
const conflict = (message, extra) => new ApiError(message, 409, extra);

// PostgreSQL refuses an id that is not a UUID with an error instead of "no rows", so ids from a URL are checked first
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isValidId = (value) => typeof value === 'string' && value !== '' && (!isPostgresDB() || UUID_PATTERN.test(value));

const isBlank = (value) => value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

function shortText(value, label, max) {
  if (typeof value !== 'string' || value.trim() === '') throw bad(`${label} is required`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw bad(`${label} must be at most ${max} characters`);
  return trimmed;
}

function wholeNumber(value, label, { min = 0, max = MAX_QUANTITY } = {}) {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(number) || number < min || number > max) {
    throw bad(`${label} must be a whole number between ${min} and ${max}`);
  }
  return number;
}

const toBoolean = (value) => value === true || value === 1 || value === '1' || value === 't' || value === 'true';

// ---- field definitions ------------------------------------------------------------------------------------------

function fieldFromRow(row, options = []) {
  return {
    id: row.id,
    category_id: row.category_id,
    key: row.key,
    label: row.label,
    type: row.type,
    is_important: toBoolean(row.is_important),
    is_required: toBoolean(row.is_required),
    is_core: toBoolean(row.is_core),
    is_hidden: toBoolean(row.is_hidden),
    is_card_title: toBoolean(row.is_card_title),
    yellow_days: row.yellow_days ?? null,
    red_days: row.red_days ?? null,
    sort_order: row.sort_order,
    options
  };
}

function slugify(label) {
  const slug = label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 90);
  return /^[a-z]/.test(slug) ? slug : `field_${slug}`.replace(/_$/, '');
}

function checkThresholds(type, yellow, red) {
  const present = (value) => value !== undefined && value !== null && value !== '';
  if (!present(yellow) && !present(red)) return { yellow_days: null, red_days: null };
  if (type !== 'expiry') throw bad('Yellow and red thresholds only apply to expiration date fields');
  const yellow_days = present(yellow) ? wholeNumber(yellow, 'yellow_days', { max: 36500 }) : null;
  const red_days = present(red) ? wholeNumber(red, 'red_days', { max: 36500 }) : null;
  if (yellow_days !== null && red_days !== null && red_days > yellow_days) {
    throw bad('red_days cannot be larger than yellow_days');
  }
  return { yellow_days, red_days };
}

function cleanOptionList(list) {
  if (!Array.isArray(list)) throw bad('options must be a list of values');
  const values = list.map((value) => shortText(value, 'An option', 255));
  if (new Set(values).size !== values.length) throw bad('options must not repeat a value');
  return values;
}

export class CategoryField {
  static async listForCategory(categoryId) {
    if (!isValidId(categoryId)) return [];
    const p = params();
    const rows = await query(`SELECT * FROM category_fields WHERE category_id = ${p.add(categoryId)} ORDER BY sort_order, created_at, key`, p.values);
    return CategoryField.withOptions(rows);
  }

  // Only the options of the given fields are read
  static async withOptions(rows) {
    if (rows.length === 0) return [];
    const p = params();
    const marks = rows.map((row) => p.add(row.id));
    const options = await query(`SELECT * FROM category_field_options WHERE field_id IN (${marks.join(', ')}) ORDER BY sort_order, value`, p.values);
    const byField = new Map();
    for (const option of options) {
      if (!byField.has(option.field_id)) byField.set(option.field_id, []);
      byField.get(option.field_id).push({ id: option.id, value: option.value, sort_order: option.sort_order });
    }
    return rows.map((row) => fieldFromRow(row, byField.get(row.id) || []));
  }

  // Fields of several categories at once; dropdown options are only read when asked for
  static async listForCategories(categoryIds, { options = true } = {}) {
    const ids = categoryIds.filter(isValidId);
    if (ids.length === 0) return [];
    const p = params();
    const marks = ids.map((id) => p.add(id));
    const rows = await query(`SELECT * FROM category_fields WHERE category_id IN (${marks.join(', ')}) ORDER BY sort_order, created_at, key`, p.values);
    return options ? CategoryField.withOptions(rows) : rows.map((row) => fieldFromRow(row));
  }

  static async getById(id) {
    if (!isValidId(id)) return null;
    const p = params();
    const row = await queryOne(`SELECT * FROM category_fields WHERE id = ${p.add(id)}`, p.values);
    return row ? (await CategoryField.withOptions([row]))[0] : null;
  }

  static async create(categoryId, body = {}) {
    const category = isValidId(categoryId) && await queryOne(`SELECT id FROM categories WHERE id = ${isPostgresDB() ? '$1' : '?'}`, [categoryId]);
    if (!category) throw notFound('Category not found');
    const label = shortText(body.label, 'Label', 255);
    if (!FIELD_TYPES.includes(body.type)) throw bad(`type must be one of: ${FIELD_TYPES.join(', ')}`);
    const { yellow_days, red_days } = checkThresholds(body.type, body.yellow_days, body.red_days);
    let options = [];
    if (body.options !== undefined && body.options !== null) {
      if (body.type !== 'dropdown') throw bad('Only dropdown fields have options');
      options = cleanOptionList(body.options);
    }

    const existing = await CategoryField.listForCategory(categoryId);
    let key = body.key === undefined ? slugify(label) : body.key;
    if (typeof key !== 'string' || !/^[a-z][a-z0-9_]{0,99}$/.test(key)) {
      throw bad('key must start with a lowercase letter and use only lowercase letters, digits and underscores');
    }
    if (body.key !== undefined && existing.some((field) => field.key === key)) throw conflict('This category already has a field with that key');
    const taken = new Set(existing.map((field) => field.key));
    const base = key;
    for (let n = 2; taken.has(key); n += 1) key = `${base}_${n}`.slice(0, 100);

    const sortOrder = body.sort_order === undefined ? existing.length : wholeNumber(body.sort_order, 'sort_order', { min: -1000000, max: 1000000 });
    const id = uuidv4();
    const important = body.is_important === undefined ? false : Boolean(body.is_important);
    const statements = [];
    {
      const p = params();
      statements.push({
        sql: `INSERT INTO category_fields (id, category_id, key, label, type, is_important, is_required, yellow_days, red_days, sort_order)
              VALUES (${[id, categoryId, key, label, body.type, important, Boolean(body.is_required), yellow_days, red_days, sortOrder].map((v) => p.add(v)).join(', ')})`,
        params: p.values
      });
    }
    options.forEach((value, index) => statements.push(CategoryField.insertOption(id, value, index)));
    await execTransaction(statements);
    return CategoryField.getById(id);
  }

  static insertOption(fieldId, value, sortOrder) {
    const p = params();
    return {
      sql: `INSERT INTO category_field_options (id, field_id, value, sort_order) VALUES (${[uuidv4(), fieldId, value, sortOrder].map((v) => p.add(v)).join(', ')})`,
      params: p.values
    };
  }

  static async countValues(fieldId) {
    const p = params();
    const row = await queryOne(`SELECT COUNT(*) AS count FROM entry_values WHERE field_id = ${p.add(fieldId)}`, p.values);
    return Number(row?.count || 0);
  }

  // The key never changes. A field that already holds values cannot change type: that needs a conversion step.
  static async update(id, body = {}) {
    const field = await CategoryField.getById(id);
    if (!field) return null;
    const sets = [];
    const p = params();
    if (body.label !== undefined) sets.push(`label = ${p.add(shortText(body.label, 'Label', 255))}`);
    if (field.is_core && body.is_important === false) throw bad('The Name field is always important');
    if (field.is_core && body.type !== undefined && body.type !== field.type) throw bad('The Name field is always text');
    if (body.is_important !== undefined && !field.is_core) sets.push(`is_important = ${p.add(Boolean(body.is_important))}`);
    if (body.is_required !== undefined) sets.push(`is_required = ${p.add(Boolean(body.is_required))}`);
    // Only the Name field can be left out of the forms and the table, and only while nothing requires it
    if (body.is_hidden !== undefined) {
      if (Boolean(body.is_hidden) && !field.is_core) throw bad('Only the Name field can be hidden');
      sets.push(`is_hidden = ${p.add(Boolean(body.is_hidden))}`);
    }
    const willBeRequired = body.is_required !== undefined ? Boolean(body.is_required) : field.is_required;
    const willBeHidden = body.is_hidden !== undefined ? Boolean(body.is_hidden) : field.is_hidden;
    if (willBeRequired && willBeHidden) throw bad('A required field cannot be hidden');
    if (body.sort_order !== undefined) sets.push(`sort_order = ${p.add(wholeNumber(body.sort_order, 'sort_order', { min: -1000000, max: 1000000 }))}`);

    // The title of an item card on phones: the fields marked here, joined in field order
    const statements = [];
    if (body.is_card_title !== undefined) {
      const makeTitle = Boolean(body.is_card_title);
      if (makeTitle && ['boolean', 'expiry'].includes(field.type)) throw bad('A yes/no or expiration date field cannot be part of the card title');
      sets.push(`is_card_title = ${p.add(makeTitle)}`);
    }

    let type = field.type;
    if (body.type !== undefined && body.type !== field.type) {
      if (!FIELD_TYPES.includes(body.type)) throw bad(`type must be one of: ${FIELD_TYPES.join(', ')}`);
      const used = await CategoryField.countValues(id);
      if (used > 0) throw conflict('This field already has values, so its type cannot be changed', { in_use: used });
      type = body.type;
      sets.push(`type = ${p.add(type)}`);
      if (['boolean', 'expiry'].includes(type)) sets.push(`is_card_title = ${p.add(false)}`);
      if (field.type === 'dropdown') {
        const dropOptions = params();
        statements.push({ sql: `DELETE FROM category_field_options WHERE field_id = ${dropOptions.add(id)}`, params: dropOptions.values });
      }
    }
    if (body.yellow_days !== undefined || body.red_days !== undefined || type !== field.type) {
      const yellow = body.yellow_days !== undefined ? body.yellow_days : (type === field.type ? field.yellow_days : null);
      const red = body.red_days !== undefined ? body.red_days : (type === field.type ? field.red_days : null);
      const thresholds = checkThresholds(type, yellow, red);
      sets.push(`yellow_days = ${p.add(thresholds.yellow_days)}`, `red_days = ${p.add(thresholds.red_days)}`);
    }
    if (sets.length > 0) statements.unshift({ sql: `UPDATE category_fields SET ${sets.join(', ')} WHERE id = ${p.add(id)}`, params: p.values });
    if (statements.length > 0) await execTransaction(statements);
    return CategoryField.getById(id);
  }

  // Saves a new order for all the fields of a category at once: the list must hold every field of the category exactly once
  static async reorder(categoryId, fieldIds) {
    if (!isValidId(categoryId) || !(await queryOne(`SELECT id FROM categories WHERE id = ${isPostgresDB() ? '$1' : '?'}`, [categoryId]))) throw notFound('Category not found');
    if (!Array.isArray(fieldIds) || fieldIds.some((id) => typeof id !== 'string')) throw bad('field_ids must be a list of field ids');
    const current = await CategoryField.listForCategory(categoryId);
    const known = new Set(current.map((field) => field.id));
    if (new Set(fieldIds).size !== fieldIds.length || fieldIds.length !== known.size || fieldIds.some((id) => !known.has(id))) {
      throw conflict('The list of fields changed. Reload the category and try again.');
    }
    const statements = fieldIds.map((id, position) => {
      const p = params();
      return { sql: `UPDATE category_fields SET sort_order = ${p.add(position)} WHERE id = ${p.add(id)} AND category_id = ${p.add(categoryId)}`, params: p.values };
    });
    if (statements.length > 0) await execTransaction(statements);
    return CategoryField.listForCategory(categoryId);
  }

  // A field with values is only deleted when the caller confirms with force, which removes those values too
  static async delete(id, { force = false } = {}) {
    const field = await CategoryField.getById(id);
    if (!field) return null;
    if (field.is_core) throw bad('The Name field cannot be removed');
    const used = await CategoryField.countValues(id);
    if (used > 0 && !force) return { inUse: used };
    await execTransaction(CategoryField.deleteStatements([id]));
    return { id };
  }

  static deleteStatements(fieldIds) {
    const statements = [];
    for (const table of ['entry_values', 'category_field_options']) {
      for (const fieldId of fieldIds) {
        const p = params();
        statements.push({ sql: `DELETE FROM ${table} WHERE field_id = ${p.add(fieldId)}`, params: p.values });
      }
    }
    for (const fieldId of fieldIds) {
      const p = params();
      statements.push({ sql: `DELETE FROM category_fields WHERE id = ${p.add(fieldId)}`, params: p.values });
    }
    return statements;
  }

  // ---- dropdown options ----
  static async addOption(fieldId, value, sortOrder) {
    const field = await CategoryField.getById(fieldId);
    if (!field) return null;
    if (field.type !== 'dropdown') throw bad('Only dropdown fields have options');
    const clean = shortText(value, 'Value', 255);
    if (field.options.some((option) => option.value === clean)) throw conflict('That value already exists for this field');
    const order = sortOrder === undefined ? field.options.length : wholeNumber(sortOrder, 'sort_order', { min: -1000000, max: 1000000 });
    await execTransaction([CategoryField.insertOption(fieldId, clean, order)]);
    return CategoryField.getById(fieldId);
  }

  static async getOption(optionId) {
    if (!isValidId(optionId)) return null;
    const p = params();
    return queryOne(`SELECT * FROM category_field_options WHERE id = ${p.add(optionId)}`, p.values);
  }

  // Renaming a value updates the items that use it in the same transaction
  static async updateOption(optionId, body = {}) {
    const option = await CategoryField.getOption(optionId);
    if (!option) return null;
    const statements = [];
    const sets = [];
    const p = params();
    if (body.sort_order !== undefined) sets.push(`sort_order = ${p.add(wholeNumber(body.sort_order, 'sort_order', { min: -1000000, max: 1000000 }))}`);
    if (body.value !== undefined) {
      const value = shortText(body.value, 'Value', 255);
      if (value !== option.value) {
        const dup = params();
        const clash = await queryOne(`SELECT id FROM category_field_options WHERE field_id = ${dup.add(option.field_id)} AND value = ${dup.add(value)}`, dup.values);
        if (clash) throw conflict('That value already exists for this field');
        sets.push(`value = ${p.add(value)}`);
        const rename = params();
        statements.push({
          sql: `UPDATE entry_values SET text_value = ${rename.add(value)} WHERE field_id = ${rename.add(option.field_id)} AND text_value = ${rename.add(option.value)}`,
          params: rename.values
        });
      }
    }
    if (sets.length > 0) statements.unshift({ sql: `UPDATE category_field_options SET ${sets.join(', ')} WHERE id = ${p.add(optionId)}`, params: p.values });
    if (statements.length > 0) await execTransaction(statements);
    return CategoryField.getById(option.field_id);
  }

  // An option that items use is only removed with force, which clears that field on those items
  static async removeOption(optionId, { force = false } = {}) {
    const option = await CategoryField.getOption(optionId);
    if (!option) return null;
    const used = params();
    const row = await queryOne(`SELECT COUNT(*) AS count FROM entry_values WHERE field_id = ${used.add(option.field_id)} AND text_value = ${used.add(option.value)}`, used.values);
    const count = Number(row?.count || 0);
    if (count > 0 && !force) return { inUse: count };
    const statements = [];
    if (count > 0) {
      const clear = params();
      statements.push({ sql: `DELETE FROM entry_values WHERE field_id = ${clear.add(option.field_id)} AND text_value = ${clear.add(option.value)}`, params: clear.values });
    }
    const remove = params();
    statements.push({ sql: `DELETE FROM category_field_options WHERE id = ${remove.add(optionId)}`, params: remove.values });
    await execTransaction(statements);
    return { id: optionId };
  }

  // Used when a category is deleted: its definitions go with it (callers have checked it holds no entries)
  static async deleteStatementsForCategory(categoryId) {
    const fields = await CategoryField.listForCategory(categoryId);
    return CategoryField.deleteStatements(fields.map((field) => field.id));
  }
}

// ---- values -------------------------------------------------------------------------------------------------------

function isRealDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

// Turns what the client sent for one field into the column it is stored in. A blank value means "no value".
export function toStoredValue(field, value) {
  if (isBlank(value)) return null;
  const label = field.label;
  switch (field.type) {
    case 'text': {
      if (typeof value !== 'string') throw bad(`${label} must be text`);
      if (value.length > 2000) throw bad(`${label} must be at most 2000 characters`);
      return { column: 'text_value', value: value.trim() };
    }
    case 'dropdown': {
      if (typeof value !== 'string' || !field.options.some((option) => option.value === value)) {
        throw bad(`${label} must be one of the values defined for this field`);
      }
      return { column: 'text_value', value };
    }
    case 'boolean': {
      if (typeof value !== 'boolean') throw bad(`${label} must be true or false`);
      return { column: 'bool_value', value };
    }
    case 'expiry': {
      if (typeof value !== 'string' || !isRealDate(value)) throw bad(`${label} must be a date written as YYYY-MM-DD`);
      return { column: 'date_value', value };
    }
    case 'integer': {
      const number = typeof value === 'string' ? Number(value) : value;
      if (!Number.isInteger(number) || Math.abs(number) > Number.MAX_SAFE_INTEGER) throw bad(`${label} must be a whole number`);
      return { column: 'number_value', value: number };
    }
    case 'decimal': {
      const number = typeof value === 'string' ? Number(value) : value;
      if (typeof number !== 'number' || !Number.isFinite(number)) throw bad(`${label} must be a number`);
      return { column: 'number_value', value: number };
    }
    default:
      throw bad(`${label} has an unknown type`);
  }
}

const VALUE_COLUMNS = ['text_value', 'number_value', 'date_value', 'bool_value'];

function readValue(field, row) {
  switch (field.type) {
    case 'boolean': return row.bool_value === null || row.bool_value === undefined ? null : toBoolean(row.bool_value);
    case 'integer':
    case 'decimal': return row.number_value === null || row.number_value === undefined ? null : Number(row.number_value);
    case 'expiry': return row.date_value ?? null;
    default: return row.text_value ?? null;
  }
}

// Validates the whole `values` object against the category's fields. Unknown keys are an error, never ignored.
function parseValues(fields, values, { partial }) {
  if (values === undefined || values === null) return [];
  if (typeof values !== 'object' || Array.isArray(values)) throw bad('values must be an object keyed by field key');
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const parsed = [];
  for (const [key, value] of Object.entries(values)) {
    const field = byKey.get(key);
    if (!field) throw bad(`Unknown field: ${key}`);
    parsed.push({ field, stored: toStoredValue(field, value) });
  }
  return partial ? parsed : parsed.filter((entry) => entry.stored !== null);
}

function insertValueStatement(entryId, field, stored) {
  const p = params();
  const columns = ['entry_id', 'field_id', stored.column];
  const placeholders = [p.add(entryId), p.add(field.id), p.add(stored.value)];
  return { sql: `INSERT INTO entry_values (${columns.join(', ')}) VALUES (${placeholders.join(', ')})`, params: p.values };
}

function deleteValueStatement(entryId, fieldId) {
  const p = params();
  return { sql: `DELETE FROM entry_values WHERE entry_id = ${p.add(entryId)} AND field_id = ${p.add(fieldId)}`, params: p.values };
}

// ---- entries ------------------------------------------------------------------------------------------------------

function displayName(entry, fields, values) {
  const parts = fields
    .filter((field) => field.is_important && !['boolean', 'expiry'].includes(field.type))
    .map((field) => values[field.key])
    .filter((value) => value !== null && value !== undefined && value !== '')
    .map(String);
  return parts.length > 0 ? parts.join(' ') : entry.category_name;
}

async function containerExists(containerId) {
  if (!isValidId(containerId)) return null;
  const p = params();
  return queryOne(`SELECT id FROM containers WHERE id = ${p.add(containerId)}`, p.values);
}

const ENTRY_SELECT = `
  SELECT e.*, c.name AS category_name, b.storage_id, b.box_name
  FROM entries e
  JOIN categories c ON c.id = e.category_id
  LEFT JOIN containers b ON b.id = e.container_id`;

export class Entry {
  // Adds each entry's values (keyed by field key) and its display name
  static async hydrate(rows) {
    if (rows.length === 0) return [];
    const categoryIds = [...new Set(rows.map((row) => row.category_id))];
    const fields = await CategoryField.listForCategories(categoryIds, { options: false });
    const fieldById = new Map(fields.map((field) => [field.id, field]));
    const fieldsByCategory = new Map();
    for (const field of fields) {
      if (!fieldsByCategory.has(field.category_id)) fieldsByCategory.set(field.category_id, []);
      fieldsByCategory.get(field.category_id).push(field);
    }
    // Keyed by field key, so no inherited property such as "constructor" may show through
    const valuesByEntry = new Map(rows.map((row) => [row.id, Object.create(null)]));
    const ids = rows.map((row) => row.id);
    for (let start = 0; start < ids.length; start += 400) {
      const p = params();
      const marks = ids.slice(start, start + 400).map((id) => p.add(id));
      const valueRows = await query(`SELECT entry_id, field_id, text_value, number_value, CAST(date_value AS TEXT) AS date_value, bool_value FROM entry_values WHERE entry_id IN (${marks.join(', ')})`, p.values);
      for (const valueRow of valueRows) {
        const field = fieldById.get(valueRow.field_id);
        if (field) valuesByEntry.get(valueRow.entry_id)[field.key] = readValue(field, valueRow);
      }
    }
    return rows.map((row) => {
      const categoryFields = fieldsByCategory.get(row.category_id) || [];
      const values = Object.create(null);
      for (const field of categoryFields) values[field.key] = valuesByEntry.get(row.id)[field.key] ?? null;
      return {
        id: row.id,
        category_id: row.category_id,
        category_name: row.category_name,
        container_id: row.container_id ?? null,
        storage_id: row.storage_id ?? null,
        box_name: row.box_name ?? null,
        quantity: row.quantity,
        notes: row.notes ?? '',
        values,
        display_name: displayName(row, categoryFields, values),
        created_at: row.created_at,
        updated_at: row.updated_at
      };
    });
  }

  static async getAll(filters = {}) {
    if ((filters.category_id && !isValidId(filters.category_id)) || (filters.container_id && !isValidId(filters.container_id))) return [];
    const p = params();
    const where = [];
    if (filters.category_id) where.push(`e.category_id = ${p.add(filters.category_id)}`);
    if (filters.container_id) where.push(`e.container_id = ${p.add(filters.container_id)}`);
    // Every term must be found, but each one may be found in any field, the notes, the category or the container
    for (const term of searchTerms(filters.search)) {
      const pattern = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
      const op = like();
      const match = (column) => `${column} ${op} ${p.add(pattern)} ESCAPE '\\'`;
      where.push(`(${[
        match('e.notes'), match('c.name'), match('b.storage_id'), match('b.box_name'),
        `EXISTS (SELECT 1 FROM entry_values v WHERE v.entry_id = e.id AND (${[
          match('v.text_value'), match('CAST(v.number_value AS TEXT)'), match('CAST(v.date_value AS TEXT)')
        ].join(' OR ')}))`
      ].join(' OR ')})`);
    }
    const rows = await query(`${ENTRY_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.name, e.created_at, e.id`, p.values);
    return Entry.hydrate(rows);
  }

  static async getById(id) {
    if (!isValidId(id)) return null;
    const p = params();
    const row = await queryOne(`${ENTRY_SELECT} WHERE e.id = ${p.add(id)}`, p.values);
    return row ? (await Entry.hydrate([row]))[0] : null;
  }

  static async create(body = {}) {
    if (isBlank(body.category_id)) throw bad('category_id is required');
    if (!isValidId(body.category_id)) throw notFound('Category not found');
    const categoryCheck = params();
    const category = await queryOne(`SELECT id FROM categories WHERE id = ${categoryCheck.add(body.category_id)}`, categoryCheck.values);
    if (!category) throw notFound('Category not found');
    const quantity = body.quantity === undefined ? 0 : wholeNumber(body.quantity, 'Quantity');
    if (body.notes !== undefined && body.notes !== null && typeof body.notes !== 'string') throw bad('notes must be text');
    const containerId = isBlank(body.container_id) ? null : body.container_id;
    if (containerId !== null && !(await containerExists(containerId))) throw bad('Container not found');
    const fields = await CategoryField.listForCategory(body.category_id);
    const values = parseValues(fields, body.values, { partial: false });
    for (const field of fields.filter((item) => item.is_required)) {
      if (!values.some((entry) => entry.field.id === field.id)) throw bad(`${field.label} is required`);
    }

    const id = uuidv4();
    const p = params();
    const statements = [{
      sql: `INSERT INTO entries (id, category_id, container_id, quantity, notes) VALUES (${[id, body.category_id, containerId, quantity, body.notes ?? ''].map((v) => p.add(v)).join(', ')})`,
      params: p.values
    }];
    for (const { field, stored } of values) statements.push(insertValueStatement(id, field, stored));
    await execTransaction(statements);
    return Entry.getById(id);
  }

  // Creates many items of one category in a single transaction (CSV import). rows: [{ values, quantity, notes,
  // container_id }]. newOptions: [{ key, value }] dropdown values to define first. Any bad row fails the whole import.
  static async importRows(categoryId, rows, newOptions = []) {
    if (!isValidId(categoryId)) throw notFound('Category not found');
    const categoryCheck = params();
    if (!(await queryOne(`SELECT id FROM categories WHERE id = ${categoryCheck.add(categoryId)}`, categoryCheck.values))) throw notFound('Category not found');
    const fields = await CategoryField.listForCategory(categoryId);
    const statements = [];
    for (const { key, value } of newOptions) {
      const field = fields.find((item) => item.key === key && item.type === 'dropdown');
      if (!field) throw bad(`Unknown dropdown field: ${key}`);
      if (field.options.some((option) => option.value === value)) continue;
      const clean = shortText(value, 'Value', 255);
      statements.push(CategoryField.insertOption(field.id, clean, field.options.length));
      field.options.push({ value: clean });
    }
    const containers = new Map();
    const created = [];
    for (const [index, row] of rows.entries()) {
      const where = `Row ${row.row ?? index + 1}`;
      try {
        const quantity = row.quantity === undefined ? 0 : wholeNumber(row.quantity, 'Quantity');
        if (row.notes !== undefined && row.notes !== null && typeof row.notes !== 'string') throw bad('notes must be text');
        const containerId = isBlank(row.container_id) ? null : row.container_id;
        if (containerId !== null && !containers.has(containerId)) containers.set(containerId, Boolean(await containerExists(containerId)));
        if (containerId !== null && !containers.get(containerId)) throw bad('Container not found');
        const values = parseValues(fields, row.values, { partial: false });
        for (const field of fields.filter((item) => item.is_required)) {
          if (!values.some((entry) => entry.field.id === field.id)) throw bad(`${field.label} is required`);
        }
        const id = uuidv4();
        const p = params();
        statements.push({
          sql: `INSERT INTO entries (id, category_id, container_id, quantity, notes) VALUES (${[id, categoryId, containerId, quantity, row.notes ?? ''].map((v) => p.add(v)).join(', ')})`,
          params: p.values
        });
        for (const { field, stored } of values) statements.push(insertValueStatement(id, field, stored));
        created.push(id);
      } catch (error) {
        if (error instanceof ApiError) throw new ApiError(`${where}: ${error.message}`, error.status, error.extra);
        throw error;
      }
    }
    if (statements.length > 0) await execTransaction(statements);
    return { created: created.length };
  }

  // Only what is sent changes. In `values`, a blank value clears that field.
  static async update(id, body = {}) {
    const existing = await Entry.getById(id);
    if (!existing) return null;
    if (body.category_id !== undefined && body.category_id !== existing.category_id) throw bad('An item cannot move to another category');
    const sets = [];
    const p = params();
    if (body.quantity !== undefined) sets.push(`quantity = ${p.add(wholeNumber(body.quantity, 'Quantity'))}`);
    if (body.notes !== undefined) {
      if (body.notes !== null && typeof body.notes !== 'string') throw bad('notes must be text');
      sets.push(`notes = ${p.add(body.notes ?? '')}`);
    }
    if (body.container_id !== undefined) {
      const containerId = isBlank(body.container_id) ? null : body.container_id;
      if (containerId !== null && !(await containerExists(containerId))) throw bad('Container not found');
      sets.push(`container_id = ${p.add(containerId)}`);
    }
    const fields = await CategoryField.listForCategory(existing.category_id);
    // A text value sent back unchanged is kept as it is, so long text migrated from the old tables can still be saved with the rest
    const sent = body.values && typeof body.values === 'object' && !Array.isArray(body.values)
      ? Object.fromEntries(Object.entries(body.values).filter(([key, value]) => !(typeof value === 'string' && value === existing.values?.[key])))
      : body.values;
    const values = parseValues(fields, sent, { partial: true });
    // A required field can be changed but never emptied; an item that never had a value is not blocked from saving other changes
    for (const { field, stored } of values) {
      if (field.is_required && stored === null && !isBlank(existing.values?.[field.key])) throw bad(`${field.label} is required`);
    }

    const statements = [];
    sets.push(`updated_at = ${NOW()}`);
    statements.push({ sql: `UPDATE entries SET ${sets.join(', ')} WHERE id = ${p.add(id)}`, params: p.values });
    for (const { field, stored } of values) {
      statements.push(deleteValueStatement(id, field.id));
      if (stored !== null) statements.push(insertValueStatement(id, field, stored));
    }
    await execTransaction(statements);
    return Entry.getById(id);
  }

  // Changes the quantity only if it is still what the caller saw
  static async setQuantity(id, quantity, expectedQuantity) {
    if (!isValidId(id)) return { notFound: true };
    const p = params();
    const rows = await execReturning(
      `UPDATE entries SET quantity = ${p.add(quantity)}, updated_at = ${NOW()} WHERE id = ${p.add(id)} AND quantity = ${p.add(expectedQuantity)} RETURNING id, quantity`,
      p.values
    );
    if (rows.length > 0) return { entry: rows[0] };
    const lookup = params();
    const current = await queryOne(`SELECT id, quantity FROM entries WHERE id = ${lookup.add(id)}`, lookup.values);
    return current ? { conflict: true, quantity: current.quantity } : { notFound: true };
  }

  static async delete(id) {
    const existing = isValidId(id) && await queryOne(`SELECT id FROM entries WHERE id = ${isPostgresDB() ? '$1' : '?'}`, [id]);
    if (!existing) return null;
    const values = params();
    const entry = params();
    await execTransaction([
      { sql: `DELETE FROM entry_values WHERE entry_id = ${values.add(id)}`, params: values.values },
      { sql: `DELETE FROM entries WHERE id = ${entry.add(id)}`, params: entry.values }
    ]);
    return { id };
  }

  static async countForCategory(categoryId) {
    if (!isValidId(categoryId)) return 0;
    const p = params();
    const row = await queryOne(`SELECT COUNT(*) AS count FROM entries WHERE category_id = ${p.add(categoryId)}`, p.values);
    return Number(row?.count || 0);
  }
}

// Every operation that changes definitions or entries goes through the lock
for (const name of ['create', 'update', 'delete', 'reorder', 'addOption', 'updateOption', 'removeOption']) {
  const original = CategoryField[name];
  CategoryField[name] = (...args) => withDefinitionLock(() => original.apply(CategoryField, args));
}
for (const name of ['create', 'update', 'delete', 'importRows']) {
  const original = Entry[name];
  Entry[name] = (...args) => withDefinitionLock(() => original.apply(Entry, args));
}
