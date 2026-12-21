import { v4 as uuidv4 } from 'uuid';
import { query, queryOne, exec, execTransaction, isPostgresDB } from '../db.js';

// Moves the built-in categories (screws, nuts, ...) into the custom category structure: one category per built-in kind
// with its fields and dropdown options, and every old row as an entry that keeps its id.
//
// The screens now read and write entries, so the old rows are copied once (a marker in app_settings records it) and
// never again: later edits and deletes are not undone by a restart. The old tables are not modified or deleted.
// Field definitions are only added when missing and never changed.

export const COPIED_MARKER = 'builtin_entries_copied';

const mark = (index) => (isPostgresDB() ? `$${index}` : '?');

const toText = (value) => {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text === '' ? null : text;
};
const toNumber = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};
const toBool = (value) => {
  if (value === null || value === undefined) return null;
  return value === true || value === 1 || value === '1' || value === 't' || String(value).toLowerCase() === 'true';
};
const toDay = (value) => {
  const text = toText(value);
  const day = text && text.slice(0, 10);
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
};

const text = (key, label, extra = {}) => ({ key, label, type: 'text', get: (row) => toText(row[key]), ...extra });
const dropdown = (key, label, enumType, extra = {}) => ({ key, label, type: 'dropdown', enumType, get: (row) => toText(row[key]), ...extra });
const decimal = (key, label, extra = {}) => ({ key, label, type: 'decimal', get: (row) => toNumber(row[key]), ...extra });
const bool = (key, label, extra = {}) => ({ key, label, type: 'boolean', get: (row) => toBool(row[key]) ?? false, ...extra });
const important = { is_important: true };

// A row from washers_bearings is a washer unless its type says bearing
const isBearing = (row) => String(row.category || '').toLowerCase() === 'bearing';

const wbFields = (extra = []) => [
  text('name', 'Name', important),
  dropdown('subtype', 'Subtype', 'washer_bearing_subtype', important),
  decimal('inner_diameter', 'Inner Diameter (mm)'),
  decimal('outer_diameter', 'Outer Diameter (mm)'),
  decimal('thickness', 'Thickness (mm)'),
  ...extra,
  dropdown('material', 'Material', 'washer_bearing_material')
];

export const BUILT_IN_CATEGORIES = [
  {
    legacy_key: 'screws', name: 'Screws', emoji: '🔩', sources: [{ table: 'screws' }],
    fields: [
      dropdown('size', 'Size', 'screw_size', important), text('length', 'Length', important),
      dropdown('head_type', 'Head Type', 'screw_head_type', important), dropdown('drive_type', 'Drive Type', 'screw_drive_type', important),
      dropdown('thread_type', 'Thread Type', 'screw_thread_type'), dropdown('color', 'Color', 'screw_color'),
      dropdown('material', 'Material', 'screw_material')
    ]
  },
  {
    legacy_key: 'nuts', name: 'Nuts', emoji: '⚙️', sources: [{ table: 'nuts' }],
    fields: [
      dropdown('size', 'Size', 'nut_size', important), dropdown('type', 'Type', 'nut_type', important),
      dropdown('color', 'Color', 'nut_color', important), bool('has_washer', 'Has Washer')
    ]
  },
  {
    legacy_key: 'washers', name: 'Washers', emoji: '⚪',
    sources: [{ table: 'washers_bearings', accept: (row) => !isBearing(row) }],
    fields: wbFields()
  },
  {
    legacy_key: 'bearings', name: 'Bearings', emoji: '🛞',
    sources: [
      { table: 'washers_bearings', accept: isBearing },
      {
        table: 'bearings',
        map: (row) => ({
          ...row, name: row.name, subtype: row.seal_type || row.type,
          inner_diameter: row.id_inner, outer_diameter: row.od, thickness: row.width
        })
      }
    ],
    fields: wbFields([bool('flanged', 'Flanged')])
  },
  {
    legacy_key: 'rc_parts', name: 'RC Parts', emoji: '🏎️', sources: [{ table: 'rc_parts' }],
    fields: [
      dropdown('company', 'Company', 'rc_company', important), dropdown('model', 'Model', 'rc_model', important),
      text('item_code', 'Item Code', important),
      // RC parts are identified by their code; a name is kept only where some row has one
      text('name', 'Name', { onlyIfData: true })
    ]
  },
  {
    legacy_key: 'oils_pastes', name: 'Oils/Pastes', emoji: '🛢️', sources: [{ table: 'oil_pastes' }],
    fields: [
      dropdown('company', 'Company', 'oil_paste_company', important), dropdown('type', 'Type', 'oil_paste_type', important),
      text('characteristic', 'Characteristic')
    ]
  },
  {
    legacy_key: 'batteries', name: 'Batteries', emoji: '🔋', sources: [{ table: 'batteries' }],
    fields: [
      dropdown('size', 'Size', 'battery_size'), dropdown('company', 'Company', 'battery_company', important),
      dropdown('model', 'Model', 'battery_model', important), dropdown('type', 'Type', 'battery_type'),
      { key: 'expiration_date', label: 'Expiration', type: 'expiry', yellow_days: 90, red_days: 0, get: (row) => toDay(row.expiration_text) },
      { key: 'mah', label: 'Capacity (mAh)', type: 'integer', get: (row) => toNumber(row.mah) },
      bool('rechargeable', 'Rechargeable')
    ]
  },
  {
    legacy_key: 'other_items', name: 'Other Items', emoji: '📦',
    sources: [
      { table: 'other_items' },
      // The old generic items table: its type and name carry over, its free-form parameters wait in a field for review
      {
        table: 'items',
        map: (row) => ({ ...row, old_parameters: parametersText(row.parameters) })
      }
    ],
    fields: [
      dropdown('item_type', 'Item Type', 'other_item_type', important), text('name', 'Name', important),
      text('size', 'Size'), text('company', 'Company'),
      text('old_parameters', 'Old Parameters', { onlyIfData: true })
    ]
  },
  {
    legacy_key: 'cables', name: 'Cables', emoji: '🔌', sources: [{ table: 'cables' }],
    fields: [
      dropdown('cable_type', 'Cable Type', 'cable_type', important), dropdown('end_a', 'End A', 'cable_end', important),
      dropdown('end_b', 'End B', 'cable_end', important), text('length', 'Length'),
      dropdown('gauge', 'Gauge', 'cable_gauge'), dropdown('color', 'Color', 'cable_color'),
      dropdown('company', 'Company', 'cable_company'), text('name', 'Name')
    ]
  }
];

function parametersText(parameters) {
  if (parameters === null || parameters === undefined) return null;
  let value = parameters;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '' || trimmed === '{}' || trimmed === 'null') return null;
    return trimmed;
  }
  if (typeof value === 'object' && Object.keys(value).length === 0) return null;
  return JSON.stringify(value);
}

async function readSource(source) {
  // A failed read must stop the migration: carrying on would rebuild the entries from nothing
  const extra = source.table === 'batteries' ? ', CAST(expiration_date AS TEXT) AS expiration_text' : '';
  const rows = await query(`SELECT *${extra} FROM ${source.table}`);
  const accept = source.accept || (() => true);
  const map = source.map || ((row) => row);
  return rows.filter(accept).map(map);
}

async function ensureCategory(spec) {
  const byKey = await queryOne(`SELECT id, emoji FROM categories WHERE legacy_key = ${mark(1)}`, [spec.legacy_key]);
  if (byKey) {
    if (!byKey.emoji) await exec(`UPDATE categories SET emoji = ${mark(1)} WHERE id = ${mark(2)}`, [spec.emoji, byKey.id]);
    return byKey.id;
  }
  const existing = await queryOne(`SELECT id FROM categories WHERE name = ${mark(1)}`, [spec.name]);
  if (existing) {
    // A category of that name the user built with their own fields is left alone; the built-in one gets another name
    const own = await queryOne(
      `SELECT (SELECT COUNT(*) FROM category_fields WHERE category_id = ${mark(1)}) + (SELECT COUNT(*) FROM entries WHERE category_id = ${mark(2)}) AS count`,
      [existing.id, existing.id]
    );
    if (Number(own.count) === 0) {
      await exec(`UPDATE categories SET legacy_key = ${mark(1)}, emoji = COALESCE(emoji, ${mark(2)}) WHERE id = ${mark(3)}`, [spec.legacy_key, spec.emoji, existing.id]);
      return existing.id;
    }
  }
  const id = uuidv4();
  const name = existing ? `${spec.name} (built-in)` : spec.name;
  await exec(`INSERT INTO categories (id, name, emoji, legacy_key) VALUES (${mark(1)}, ${mark(2)}, ${mark(3)}, ${mark(4)})`, [id, name, spec.emoji, spec.legacy_key]);
  return id;
}

async function enumValues(enumType) {
  const rows = await query(`SELECT value FROM catalog_enums WHERE enum_type = ${mark(1)} ORDER BY value`, [enumType]);
  return rows.map((row) => row.value);
}

// Adds the fields that are missing and returns every field of the category by key
async function ensureFields(categoryId, spec, rowsByField) {
  const existing = await query(`SELECT id, key, type FROM category_fields WHERE category_id = ${mark(1)} ORDER BY sort_order`, [categoryId]);
  const byKey = new Map(existing.map((field) => [field.key, field]));
  let sortOrder = existing.length;
  for (const field of spec.fields) {
    if (byKey.has(field.key)) continue;
    if (field.onlyIfData && !rowsByField.get(field.key)?.length) continue;
    const id = uuidv4();
    const flag = isPostgresDB() ? !!field.is_important : (field.is_important ? 1 : 0);
    await exec(
      `INSERT INTO category_fields (id, category_id, key, label, type, is_important, yellow_days, red_days, sort_order)
       VALUES (${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(mark).join(', ')})`,
      [id, categoryId, field.key, field.label, field.type, flag, field.yellow_days ?? null, field.red_days ?? null, sortOrder++]
    );
    byKey.set(field.key, { id, key: field.key, type: field.type });
    if (field.type === 'dropdown') {
      const values = await enumValues(field.enumType);
      for (let index = 0; index < values.length; index += 1) {
        await exec(
          `INSERT INTO category_field_options (id, field_id, value, sort_order) VALUES (${[1, 2, 3, 4].map(mark).join(', ')})`,
          [uuidv4(), id, values[index], index]
        );
      }
    }
  }
  return byKey;
}

// A stored value that is not in the option list is added, so the value stays valid when the item is edited later
async function ensureOptions(fieldId, values) {
  const existing = new Set((await query(`SELECT value FROM category_field_options WHERE field_id = ${mark(1)}`, [fieldId])).map((row) => row.value));
  const missing = [...new Set(values)].filter((value) => !existing.has(value)).sort();
  if (missing.length === 0) return;
  const max = await queryOne(`SELECT COALESCE(MAX(sort_order), -1) AS max FROM category_field_options WHERE field_id = ${mark(1)}`, [fieldId]);
  let sortOrder = Number(max.max) + 1;
  for (const value of missing) {
    await exec(
      `INSERT INTO category_field_options (id, field_id, value, sort_order) VALUES (${[1, 2, 3, 4].map(mark).join(', ')})`,
      [uuidv4(), fieldId, value, sortOrder++]
    );
  }
}

const VALUE_COLUMN = { text: 'text_value', dropdown: 'text_value', boolean: 'bool_value', expiry: 'date_value', integer: 'number_value', decimal: 'number_value' };

async function alreadyCopied() {
  return Boolean(await queryOne(`SELECT value FROM app_settings WHERE key = ${mark(1)}`, [COPIED_MARKER]));
}

// The first run rebuilds the entries of the built-in categories from the old tables, so changes made in the old screens
// since the last start (earlier betas copied them on every start) are not lost and deleted items do not come back.
// force: only copy the old rows that have no entry yet, keeping every entry as it is (a restored 1.x backup)
// rebuild: rebuild the entries of the built-in categories from the old tables again (after the spreadsheet import writes them)
// skipIds: with force, old rows with these ids are not copied (rows that already existed before a spreadsheet import)
export async function legacyRowIds() {
  const ids = new Set();
  for (const spec of BUILT_IN_CATEGORIES) {
    for (const source of spec.sources) for (const row of await readSource(source)) ids.add(row.id);
  }
  return ids;
}

export async function migrateBuiltInCategories({ force = false, rebuild = false, skipIds = null } = {}) {
  const firstRun = rebuild || (!force && !(await alreadyCopied()));
  const copy = force || firstRun;
  const existingIds = copy && !firstRun ? new Set((await query('SELECT id FROM entries')).map((entry) => entry.id)) : new Set();
  const categoryIds = [];
  const boxIds = new Set((await query('SELECT id FROM boxes')).map((box) => box.id));
  const seen = new Set();
  const statements = [];
  const summary = {};

  for (const spec of BUILT_IN_CATEGORIES) {
    const rows = [];
    const byId = new Map();
    for (const source of spec.sources) {
      for (const row of await readSource(source)) {
        const first = byId.get(row.id);
        if (first) {
          // An earlier migration copied generic items into other_items under the same id: keep their parameters
          if (row.old_parameters && !first.old_parameters) first.old_parameters = row.old_parameters;
          continue;
        }
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        byId.set(row.id, row);
        rows.push(row);
      }
    }

    // Which optional fields have data in at least one row
    const rowsByField = new Map();
    for (const field of spec.fields) {
      if (field.onlyIfData) rowsByField.set(field.key, rows.filter((row) => field.get(row) !== null));
    }

    const categoryId = await ensureCategory(spec);
    categoryIds.push(categoryId);
    const fields = await ensureFields(categoryId, spec, rowsByField);

    for (const field of spec.fields) {
      const stored = fields.get(field.key);
      if (field.type !== 'dropdown' || stored?.type !== 'dropdown') continue;
      // While the old rows are being copied, the old catalog lists also provide options
      const catalog = copy ? await enumValues(field.enumType) : [];
      await ensureOptions(stored.id, [...catalog, ...rows.map((row) => field.get(row)).filter((value) => value !== null)]);
    }

    summary[spec.legacy_key] = rows.length;
    if (!copy) continue;

    for (const row of rows) {
      if (existingIds.has(row.id) || (skipIds && skipIds.has(row.id))) continue;
      const containerId = row.box_id && boxIds.has(row.box_id) ? row.box_id : null;
      const quantity = Math.max(0, Math.trunc(Number(row.quantity) || 0));
      const now = isPostgresDB() ? 'NOW()' : "datetime('now')";
      statements.push({
        sql: `INSERT INTO entries (id, category_id, container_id, quantity, notes, created_at, updated_at)
              VALUES (${mark(1)}, ${mark(2)}, ${mark(3)}, ${mark(4)}, ${mark(5)}, COALESCE(${mark(6)}, ${now}), COALESCE(${mark(7)}, ${now}))`,
        params: [row.id, categoryId, containerId, quantity, toText(row.notes) === null ? null : row.notes, row.created_at ?? null, row.updated_at ?? null]
      });
      for (const field of spec.fields) {
        const stored = fields.get(field.key);
        // A field whose type was changed since (possible while it was empty) no longer fits the old value
        if (!stored || stored.type !== field.type) continue;
        const value = field.get(row);
        if (value === null) continue;
        const column = VALUE_COLUMN[stored.type];
        statements.push({
          sql: `INSERT INTO entry_values (entry_id, field_id, ${column}) VALUES (${mark(1)}, ${mark(2)}, ${mark(3)})`,
          params: [row.id, stored.id, value]
        });
      }
    }
  }

  if (copy) {
    const marks = categoryIds.map((_, index) => mark(index + 1)).join(', ');
    const rebuild = firstRun ? [
      { sql: `DELETE FROM entry_values WHERE entry_id IN (SELECT id FROM entries WHERE category_id IN (${marks}))`, params: categoryIds },
      { sql: `DELETE FROM entries WHERE category_id IN (${marks})`, params: categoryIds }
    ] : [];
    await execTransaction([
      ...rebuild,
      ...statements,
      { sql: `DELETE FROM app_settings WHERE key = ${mark(1)}`, params: [COPIED_MARKER] },
      { sql: `INSERT INTO app_settings (key, value) VALUES (${mark(1)}, ${mark(2)})`, params: [COPIED_MARKER, new Date().toISOString()] }
    ]);
  }
  return summary;
}
