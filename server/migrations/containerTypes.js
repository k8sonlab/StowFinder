import { v4 as uuidv4 } from 'uuid';
import { query, queryOne, exec, isPostgresDB } from '../db.js';

const mark = (index) => (isPostgresDB() ? `$${index}` : '?');

export const DEFAULT_TYPE = { code: 'B', name: 'Boxes' };

// Container types (B = Boxes, T = Trays ...): the letter prefixes the ID of a new container, e.g. S01-T03.
// Safe to run again at any time: on start, after a restore and after a merge.
export async function ensureContainerTypes() {
  if (isPostgresDB()) {
    await exec(`CREATE TABLE IF NOT EXISTS container_types (
      id UUID PRIMARY KEY,
      code VARCHAR(1) NOT NULL UNIQUE,
      name VARCHAR(100) NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT NOW()
    )`);
    await exec('ALTER TABLE containers ADD COLUMN IF NOT EXISTS type_id UUID REFERENCES container_types(id)');
  } else {
    await exec(`CREATE TABLE IF NOT EXISTS container_types (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    )`);
    const columns = new Set((await query('PRAGMA table_info(containers)')).map((column) => column.name));
    if (!columns.has('type_id')) await exec('ALTER TABLE containers ADD COLUMN type_id TEXT REFERENCES container_types(id)');
  }

  // Every install has at least the Boxes type, and every container without a type is a box
  let box = await queryOne(`SELECT id FROM container_types WHERE code = ${mark(1)}`, [DEFAULT_TYPE.code]);
  if (!box) {
    const count = await queryOne('SELECT COUNT(*) AS count FROM container_types');
    // Only seed B when nothing else was set up (a restored list without B stays as it is)
    if (Number(count?.count) === 0) {
      const id = uuidv4();
      await exec(`INSERT INTO container_types (id, code, name, sort_order) VALUES (${[1, 2, 3, 4].map(mark).join(', ')})`, [id, DEFAULT_TYPE.code, DEFAULT_TYPE.name, 0]);
      box = { id };
    }
  }
  const fallback = box || await queryOne('SELECT id FROM container_types ORDER BY sort_order, code LIMIT 1');
  if (fallback) await exec(`UPDATE containers SET type_id = ${mark(1)} WHERE type_id IS NULL`, [fallback.id]);
}
