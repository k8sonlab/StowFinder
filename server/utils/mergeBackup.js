import { query, execTransaction, isPostgresDB } from '../db.js';
import { ensureNameFields } from '../migrations/nameFields.js';
import { ensureContainerTypes } from '../migrations/containerTypes.js';

const lower = (value) => String(value ?? '').trim().toLowerCase();

// Placeholders differ between SQLite (?) and PostgreSQL ($1)
function insert(table, row) {
  const columns = Object.keys(row);
  const marks = columns.map((_, index) => (isPostgresDB() ? `$${index + 1}` : '?'));
  return { sql: `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${marks.join(', ')})`, params: columns.map((column) => row[column] ?? null) };
}

/**
 * Add the data of a (parsed, v2) backup to the current database without removing anything.
 * Matching: locations by code, containers by storage id, categories by name, fields by key, options by value.
 * An item whose id already exists is skipped (the same backup merged twice adds nothing). Photos are not merged.
 * With dryRun nothing is written; the returned summary says what would happen.
 */
export async function mergeBackup(backup, { dryRun = false } = {}) {
  if (backup.legacy) throw new Error('A 1.x backup has no categories to merge. Restore it into an empty database instead.');
  const t = backup.tables;
  const summary = { locations: 0, containers: 0, categories: 0, fields: 0, options: 0, entries: 0, skippedEntries: 0, skippedValues: 0 };
  const statements = [];

  // Locations and containers
  const locations = await query('SELECT id, shelf_code FROM locations');
  const locationByCode = new Map(locations.map((row) => [lower(row.shelf_code), row.id]));
  const locationMap = new Map();
  for (const row of t.locations) {
    const found = locationByCode.get(lower(row.shelf_code));
    if (found) { locationMap.set(row.id, found); continue; }
    locationMap.set(row.id, row.id);
    locationByCode.set(lower(row.shelf_code), row.id);
    statements.push(insert('locations', { id: row.id, shelf_code: row.shelf_code, location: row.location, notes: row.notes }));
    summary.locations += 1;
  }
  // Container types match by letter; a letter this database does not have yet is added
  const typeByCode = new Map((await query('SELECT id, code FROM container_types')).map((row) => [row.code, row.id]));
  const typeMap = new Map();
  for (const row of t.container_types || []) {
    if (!typeByCode.has(row.code)) {
      typeByCode.set(row.code, row.id);
      statements.push(insert('container_types', { id: row.id, code: row.code, name: row.name, sort_order: row.sort_order }));
    }
    typeMap.set(row.id, typeByCode.get(row.code));
  }
  const containers = await query('SELECT id, storage_id FROM containers');
  const containerByStorage = new Map(containers.map((row) => [lower(row.storage_id), row.id]));
  const containerMap = new Map();
  for (const row of t.containers) {
    const found = containerByStorage.get(lower(row.storage_id));
    if (found) { containerMap.set(row.id, found); continue; }
    containerMap.set(row.id, row.id);
    containerByStorage.set(lower(row.storage_id), row.id);
    statements.push(insert('containers', {
      id: row.id, shelf_id: locationMap.get(row.shelf_id) ?? null, storage_id: row.storage_id, box_name: row.box_name, box_type: row.box_type,
      type_id: typeMap.get(row.type_id) ?? null
    }));
    summary.containers += 1;
  }

  // Categories, fields and options
  const categories = await query('SELECT id, name FROM categories');
  const categoryByName = new Map(categories.map((row) => [lower(row.name), row.id]));
  const fields = await query('SELECT id, category_id, key, type, is_core FROM category_fields');
  const fieldByKey = new Map(fields.map((row) => [`${row.category_id}/${row.key}`, row]));
  const coreByCategory = new Map(fields.filter((row) => row.is_core === true || Number(row.is_core) === 1).map((row) => [row.category_id, row]));
  const options = await query('SELECT field_id, value FROM category_field_options');
  const optionKeys = new Set(options.map((row) => `${row.field_id}/${row.value}`));
  let nextSort = Math.max(0, ...(await query('SELECT sort_order FROM categories')).map((row) => Number(row.sort_order) || 0)) + 1;

  const categoryMap = new Map();
  for (const row of t.categories) {
    const found = categoryByName.get(lower(row.name));
    if (found) { categoryMap.set(row.id, found); continue; }
    categoryMap.set(row.id, row.id);
    categoryByName.set(lower(row.name), row.id);
    statements.push(insert('categories', { id: row.id, name: row.name, sort_order: nextSort++, emoji: row.emoji ?? null, legacy_key: null }));
    summary.categories += 1;
  }
  const fieldMap = new Map(); // backup field id -> { id, type } (type clash = no mapping)
  for (const row of t.category_fields) {
    const categoryId = categoryMap.get(row.category_id);
    if (!categoryId) continue;
    // A category has one Name field: the incoming one is the existing one, whatever its key is
    if (row.is_core === true || Number(row.is_core) === 1) {
      const core = coreByCategory.get(categoryId);
      if (core) { fieldMap.set(row.id, { id: core.id, type: core.type }); continue; }
      coreByCategory.set(categoryId, { id: row.id, type: row.type });
    }
    const found = fieldByKey.get(`${categoryId}/${row.key}`);
    if (found) {
      if (found.type === row.type) fieldMap.set(row.id, { id: found.id, type: found.type });
      continue;
    }
    fieldMap.set(row.id, { id: row.id, type: row.type });
    fieldByKey.set(`${categoryId}/${row.key}`, { id: row.id, type: row.type });
    statements.push(insert('category_fields', {
      id: row.id, category_id: categoryId, key: row.key, label: row.label, type: row.type, is_important: row.is_important, is_required: row.is_required ?? (isPostgresDB() ? false : 0), is_core: row.is_core ?? (isPostgresDB() ? false : 0), is_hidden: row.is_hidden ?? (isPostgresDB() ? false : 0), is_card_title: row.is_card_title ?? (isPostgresDB() ? false : 0),
      yellow_days: row.yellow_days, red_days: row.red_days, sort_order: row.sort_order
    }));
    summary.fields += 1;
  }
  for (const row of t.category_field_options) {
    const mapped = fieldMap.get(row.field_id);
    if (!mapped || optionKeys.has(`${mapped.id}/${row.value}`)) continue;
    optionKeys.add(`${mapped.id}/${row.value}`);
    statements.push(insert('category_field_options', { id: row.id, field_id: mapped.id, value: row.value, sort_order: row.sort_order }));
    summary.options += 1;
  }

  // Items with their values
  const existing = new Set((await query('SELECT id FROM entries')).map((row) => row.id));
  const added = new Set();
  for (const row of t.entries) {
    const categoryId = categoryMap.get(row.category_id);
    if (!categoryId || existing.has(row.id)) { summary.skippedEntries += 1; continue; }
    added.add(row.id);
    statements.push(insert('entries', {
      id: row.id, category_id: categoryId, container_id: containerMap.get(row.container_id) ?? null,
      quantity: row.quantity, notes: row.notes, created_at: row.created_at, updated_at: row.updated_at
    }));
    summary.entries += 1;
  }
  for (const row of t.entry_values) {
    if (!added.has(row.entry_id)) continue;
    const field = fieldMap.get(row.field_id);
    if (!field) { summary.skippedValues += 1; continue; }
    statements.push(insert('entry_values', {
      entry_id: row.entry_id, field_id: field.id, text_value: row.text_value, number_value: row.number_value,
      date_value: row.date_value, bool_value: row.bool_value
    }));
  }

  if (!dryRun && statements.length > 0) {
    await execTransaction(statements);
    await ensureNameFields();
    await ensureContainerTypes();
  }
  return summary;
}
