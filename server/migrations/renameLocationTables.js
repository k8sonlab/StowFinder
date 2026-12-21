import { queryOne, exec, isPostgresDB } from '../db.js';

const exists = async (table) => {
  const row = isPostgresDB()
    ? await queryOne('SELECT to_regclass($1) AS name', [table])
    : await queryOne("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [table]);
  return Boolean(row?.name);
};

// v2 calls shelves "locations" and boxes "containers". Existing installs keep their rows: the tables are renamed in
// place; the references from other tables and the indexes follow the rename. Column names and the 'shelf' / 'box' link
// types of photo squares are unchanged.
export async function renameLocationTables() {
  for (const [from, to] of [['shelves', 'locations'], ['boxes', 'containers']]) {
    if ((await exists(from)) && !(await exists(to))) await exec(`ALTER TABLE ${from} RENAME TO ${to}`);
  }
}
