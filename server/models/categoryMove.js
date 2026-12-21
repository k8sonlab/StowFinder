import { query, queryOne, execTransaction, isPostgresDB } from '../db.js';
import { ApiError, CategoryField, isValidId, withDefinitionLock } from './customCategories.js';

// Moves every item of one category into another, mapping the old category's fields onto the new one's.
// Items keep their uid, quantity, notes and container. A field that is not mapped loses its values.
// With `deleteSource` the emptied category (and its field definitions) is removed in the same transaction.

const bad = (message) => new ApiError(message, 400);
const notFound = (message) => new ApiError(message, 404);

const NOW = () => (isPostgresDB() ? 'NOW()' : "datetime('now')");

function params() {
  const values = [];
  return { values, add(value) { values.push(value); return isPostgresDB() ? `$${values.length}` : '?'; } };
}

const VALUE_COLUMN = { text: 'text_value', dropdown: 'text_value', boolean: 'bool_value', expiry: 'date_value', integer: 'number_value', decimal: 'number_value' };

// What a value of one field type can become. Dropdown targets take any text and add missing values as options.
export function conversion(fromType, toType) {
  if (fromType === toType) return fromType === 'dropdown' ? 'options' : 'same';
  if (toType === 'text') return fromType === 'dropdown' ? 'same' : 'to_text';
  if (toType === 'dropdown' && fromType === 'text') return 'options';
  if (fromType === 'integer' && toType === 'decimal') return 'same';
  return null;
}

function asText(field, row) {
  switch (field.type) {
    case 'boolean': return Number(row.bool_value) === 1 || row.bool_value === true ? 'Yes' : 'No';
    case 'expiry': return String(row.date_value).slice(0, 10);
    default: return String(Number(row.number_value));
  }
}

async function load(sourceId, body) {
  if (!isValidId(sourceId)) throw notFound('Category not found');
  const source = await queryOne(`SELECT id, name FROM categories WHERE id = ${isPostgresDB() ? '$1' : '?'}`, [sourceId]);
  if (!source) throw notFound('Category not found');
  if (typeof body?.target_id !== 'string' || !isValidId(body.target_id)) throw bad('Choose the category to move the items to');
  if (body.target_id === sourceId) throw bad('Choose a different category to move the items to');
  const target = await queryOne(`SELECT id, name FROM categories WHERE id = ${isPostgresDB() ? '$1' : '?'}`, [body.target_id]);
  if (!target) throw bad('The category to move the items to does not exist');

  const sourceFields = await CategoryField.listForCategory(sourceId);
  const targetFields = await CategoryField.listForCategory(target.id);
  const mapping = body.mapping ?? [];
  if (!Array.isArray(mapping)) throw bad('mapping must be a list');
  const sourceById = new Map(sourceFields.map((field) => [field.id, field]));
  const targetById = new Map(targetFields.map((field) => [field.id, field]));
  const usedFrom = new Set();
  const usedTo = new Set();
  const pairs = mapping.map((pair) => {
    const from = sourceById.get(pair?.from_field_id);
    const to = targetById.get(pair?.to_field_id);
    if (!from) throw bad('A mapped field does not belong to the category being moved');
    if (!to) throw bad('A mapped field does not belong to the category receiving the items');
    if (usedFrom.has(from.id)) throw bad(`${from.label} is mapped twice`);
    if (usedTo.has(to.id)) throw bad(`${to.label} receives two fields`);
    usedFrom.add(from.id);
    usedTo.add(to.id);
    const how = conversion(from.type, to.type);
    if (!how) throw bad(`${from.label} (${from.type}) cannot be moved into ${to.label} (${to.type})`);
    return { from, to, how };
  });
  return { source, target, sourceFields, pairs, deleteSource: body.delete_source !== false };
}

async function countValues(fieldId) {
  const p = params();
  const row = await queryOne(`SELECT COUNT(*) AS count FROM entry_values WHERE field_id = ${p.add(fieldId)}`, p.values);
  return Number(row?.count || 0);
}

async function distinctTexts(fieldId) {
  const p = params();
  const rows = await query(`SELECT DISTINCT text_value FROM entry_values WHERE field_id = ${p.add(fieldId)} AND text_value IS NOT NULL ORDER BY text_value`, p.values);
  return rows.map((row) => row.text_value);
}

// What the move would do, without doing it
export async function previewMove(sourceId, body) {
  const { source, target, sourceFields, pairs, deleteSource } = await load(sourceId, body);
  const p = params();
  const entries = Number((await queryOne(`SELECT COUNT(*) AS count FROM entries WHERE category_id = ${p.add(sourceId)}`, p.values))?.count || 0);
  const mapped = [];
  const newOptions = [];
  for (const { from, to, how } of pairs) {
    mapped.push({ from_field_id: from.id, to_field_id: to.id, from_label: from.label, to_label: to.label, values: await countValues(from.id) });
    if (how === 'options') {
      const known = new Set((to.options || []).map((option) => option.value));
      const missing = (await distinctTexts(from.id)).filter((value) => !known.has(value));
      if (missing.length > 0) newOptions.push({ field_id: to.id, label: to.label, values: missing });
    }
  }
  const mappedFrom = new Set(pairs.map((pair) => pair.from.id));
  const dropped = [];
  for (const field of sourceFields) {
    if (mappedFrom.has(field.id)) continue;
    const values = await countValues(field.id);
    if (values > 0) dropped.push({ field_id: field.id, label: field.label, values });
  }
  return { source: source.name, target: target.name, entries, mapped, dropped, new_options: newOptions, delete_source: deleteSource };
}

const countEntries = async (categoryId) => {
  const p = params();
  return Number((await queryOne(`SELECT COUNT(*) AS count FROM entries WHERE category_id = ${p.add(categoryId)}`, p.values))?.count || 0);
};

// A statement that counts a category's items and stops (rolls back) the whole move when the count is not the expected one
function expectCount(categoryId, expected, message, extra) {
  const p = params();
  return {
    sql: `SELECT COUNT(*) AS count FROM entries WHERE category_id = ${p.add(categoryId)}`,
    params: p.values,
    verify: (row) => (Number(row.count) === expected ? null : new ApiError(message(Number(row.count)), 409, { ...extra, after: Number(row.count) }))
  };
}

async function applyMove(sourceId, body) {
  const { source, target, sourceFields, pairs, deleteSource } = await load(sourceId, body);
  const before = await countEntries(sourceId);
  const targetBefore = await countEntries(target.id);
  const statements = [];

  for (const { from, to, how } of pairs) {
    if (how === 'options') {
      const known = new Set((to.options || []).map((option) => option.value));
      let order = (to.options || []).length;
      for (const value of (await distinctTexts(from.id)).filter((text) => !known.has(text))) {
        statements.push(CategoryField.insertOption(to.id, value, order));
        order += 1;
      }
    }
    if (how === 'to_text') {
      const p = params();
      const rows = await query(`SELECT entry_id, number_value, CAST(date_value AS TEXT) AS date_value, bool_value FROM entry_values WHERE field_id = ${p.add(from.id)}`, p.values);
      for (const row of rows) {
        const set = params();
        statements.push({
          sql: `UPDATE entry_values SET field_id = ${set.add(to.id)}, text_value = ${set.add(asText(from, row))}, ${VALUE_COLUMN[from.type]} = NULL WHERE entry_id = ${set.add(row.entry_id)} AND field_id = ${set.add(from.id)}`,
          params: set.values
        });
      }
    } else {
      const set = params();
      statements.push({ sql: `UPDATE entry_values SET field_id = ${set.add(to.id)} WHERE field_id = ${set.add(from.id)}`, params: set.values });
    }
  }

  // Values of fields that were not mapped are dropped with the field
  const mappedFrom = new Set(pairs.map((pair) => pair.from.id));
  for (const field of sourceFields) {
    if (mappedFrom.has(field.id)) continue;
    const drop = params();
    statements.push({ sql: `DELETE FROM entry_values WHERE field_id = ${drop.add(field.id)}`, params: drop.values });
  }

  const move = params();
  statements.push({ sql: `UPDATE entries SET category_id = ${move.add(target.id)}, updated_at = ${NOW()} WHERE category_id = ${move.add(sourceId)}`, params: move.values });
  // Safety checks inside the transaction: nothing may be left behind, and the target must have gained exactly what moved
  statements.push(expectCount(sourceId, 0, (left) => `Nothing was changed: ${left} of ${before} items were still in ${source.name} after the move.`, { before }));
  statements.push(expectCount(target.id, targetBefore + before, (now) => `Nothing was changed: ${target.name} would have ${now} items instead of ${targetBefore + before}.`, { before: targetBefore }));

  if (deleteSource) {
    statements.push(...CategoryField.deleteStatements(sourceFields.map((field) => field.id)));
    const gone = params();
    statements.push({ sql: `DELETE FROM categories WHERE id = ${gone.add(sourceId)}`, params: gone.values });
  }
  await execTransaction(statements);
  return { moved: before, source_before: before, source_after: 0, target_before: targetBefore, target_after: targetBefore + before, target_id: target.id, deleted_source: deleteSource };
}

export const moveCategory = (sourceId, body) => withDefinitionLock(() => applyMove(sourceId, body));

// Deletes a field after moving its values: into another field of the same category (compatible type), or appended
// to each item's notes as "Label: value". Nothing is lost either way.
async function applyFieldMigration(fieldId, body) {
  const field = isValidId(fieldId) ? await CategoryField.getById(fieldId) : null;
  if (!field) throw notFound('Field not found');
  if (field.is_core) throw bad('The Name field cannot be removed');
  const statements = [];
  let keptInNotes = 0;
  const toNotes = body?.to_notes === true;
  const targetId = body?.target_field_id;
  if (toNotes === (targetId !== undefined && targetId !== null)) throw bad('Choose either another field or the notes to move the values to');

  if (toNotes) {
    const p = params();
    const rows = await query(
      `SELECT e.id, e.notes, v.text_value, v.number_value, CAST(v.date_value AS TEXT) AS date_value, v.bool_value
       FROM entry_values v JOIN entries e ON e.id = v.entry_id WHERE v.field_id = ${p.add(fieldId)}`, p.values);
    for (const row of rows) {
      const text = field.type === 'text' || field.type === 'dropdown' ? row.text_value : asText(field, row);
      const line = `${field.label}: ${text}`;
      const set = params();
      statements.push({
        sql: `UPDATE entries SET notes = ${set.add(row.notes ? `${row.notes}\n${line}` : line)}, updated_at = ${NOW()} WHERE id = ${set.add(row.id)}`,
        params: set.values
      });
    }
  } else {
    const target = isValidId(targetId) ? await CategoryField.getById(targetId) : null;
    if (!target || target.category_id !== field.category_id) throw bad('The field to move the values to must belong to the same category');
    if (target.id === field.id) throw bad('Choose a different field to move the values to');
    const how = conversion(field.type, target.type);
    if (!how) throw bad(`${field.label} (${field.type}) cannot be moved into ${target.label} (${target.type})`);
    // An item that already has a value in the target keeps it; the old value is added to that item's notes, not lost
    const clash = params();
    const clashing = await query(
      `SELECT e.id, e.notes, v.text_value, v.number_value, CAST(v.date_value AS TEXT) AS date_value, v.bool_value
       FROM entry_values v JOIN entries e ON e.id = v.entry_id
       WHERE v.field_id = ${clash.add(field.id)}
         AND EXISTS (SELECT 1 FROM entry_values t WHERE t.entry_id = v.entry_id AND t.field_id = ${clash.add(target.id)})`, clash.values);
    keptInNotes = clashing.length;
    for (const row of clashing) {
      const line = `${field.label}: ${field.type === 'text' || field.type === 'dropdown' ? row.text_value : asText(field, row)}`;
      const set = params();
      statements.push({
        sql: `UPDATE entries SET notes = ${set.add(row.notes ? `${row.notes}\n${line}` : line)}, updated_at = ${NOW()} WHERE id = ${set.add(row.id)}`,
        params: set.values
      });
    }
    const keep = params();
    statements.push({
      sql: `DELETE FROM entry_values WHERE field_id = ${keep.add(field.id)} AND entry_id IN (SELECT entry_id FROM (SELECT entry_id FROM entry_values WHERE field_id = ${keep.add(target.id)}) kept)`,
      params: keep.values
    });
    if (how === 'options') {
      const known = new Set((target.options || []).map((option) => option.value));
      let order = (target.options || []).length;
      for (const value of (await distinctTexts(field.id)).filter((text) => !known.has(text))) {
        statements.push(CategoryField.insertOption(target.id, value, order));
        order += 1;
      }
    }
    if (how === 'to_text') {
      const p = params();
      const rows = await query(`SELECT entry_id, number_value, CAST(date_value AS TEXT) AS date_value, bool_value FROM entry_values WHERE field_id = ${p.add(field.id)}`, p.values);
      const existing = await query(`SELECT entry_id FROM entry_values WHERE field_id = ${isPostgresDB() ? '$1' : '?'}`, [target.id]);
      const taken = new Set(existing.map((row) => row.entry_id));
      for (const row of rows) {
        if (taken.has(row.entry_id)) continue;
        const set = params();
        statements.push({
          sql: `UPDATE entry_values SET field_id = ${set.add(target.id)}, text_value = ${set.add(asText(field, row))}, ${VALUE_COLUMN[field.type]} = NULL WHERE entry_id = ${set.add(row.entry_id)} AND field_id = ${set.add(field.id)}`,
          params: set.values
        });
      }
    } else {
      const set = params();
      statements.push({ sql: `UPDATE entry_values SET field_id = ${set.add(target.id)} WHERE field_id = ${set.add(field.id)}`, params: set.values });
    }
  }
  statements.push(...CategoryField.deleteStatements([field.id]));
  await execTransaction(statements);
  return { id: field.id, migrated: true, kept_in_notes: keptInNotes };
}

export const migrateAndDeleteField = (fieldId, body) => withDefinitionLock(() => applyFieldMigration(fieldId, body));
