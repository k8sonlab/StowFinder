import { v4 as uuidv4 } from 'uuid';
import { query, exec, isPostgresDB } from '../db.js';

const mark = (index) => (isPostgresDB() ? `$${index}` : '?');
const TRUE = () => (isPostgresDB() ? true : 1);

// Every category has one core "Name" field: always important, never removed, but it can be renamed, moved between the
// other columns and made required. A category that already has a text field with the key "name" adopts it; otherwise the
// field is added in front of the others. Safe to run again at any time (on start, after a restore, for a new category).
export async function ensureNameFields({ categoryId = null } = {}) {
  const categories = categoryId
    ? await query(`SELECT id FROM categories WHERE id = ${mark(1)}`, [categoryId])
    : await query('SELECT id FROM categories');
  let added = 0;
  for (const { id } of categories) {
    const fields = await query(`SELECT id, key, type, sort_order, is_core FROM category_fields WHERE category_id = ${mark(1)}`, [id]);
    if (fields.some((field) => field.is_core === true || Number(field.is_core) === 1)) continue;
    const named = fields.find((field) => field.key === 'name' && field.type === 'text');
    if (named) {
      await exec(`UPDATE category_fields SET is_core = ${mark(1)}, is_important = ${mark(2)} WHERE id = ${mark(3)}`, [TRUE(), TRUE(), named.id]);
      continue;
    }
    const keys = new Set(fields.map((field) => field.key));
    let key = 'name';
    for (let n = 2; keys.has(key); n += 1) key = `item_name_${n}`;
    const first = fields.length > 0 ? Math.min(...fields.map((field) => Number(field.sort_order) || 0)) - 1 : 0;
    await exec(
      `INSERT INTO category_fields (id, category_id, key, label, type, is_important, is_core, sort_order) VALUES (${[1, 2, 3, 4, 5, 6, 7, 8].map(mark).join(', ')})`,
      [uuidv4(), id, key, 'Name', 'text', TRUE(), TRUE(), first]
    );
    added += 1;
  }
  return added;
}
