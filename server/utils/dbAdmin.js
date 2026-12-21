import { query, exec, isPostgresDB } from '../db.js';

// Every table of the application database, with its row count (for status and the cleanup preview)
export async function listTables() {
  const rows = isPostgresDB()
    ? await query('SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() ORDER BY tablename')
    : await query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  const tables = [];
  for (const { name } of rows) {
    const [{ count }] = await query(`SELECT COUNT(*) AS count FROM "${name}"`);
    tables.push({ name, rows: Number(count) });
  }
  return tables;
}

// Drops every table, including the old 1.x tables and the accounts. The next start creates an empty schema again.
export async function dropAllTables() {
  const tables = await listTables();
  if (isPostgresDB()) {
    if (tables.length > 0) await exec(`DROP TABLE IF EXISTS ${tables.map((table) => `"${table.name}"`).join(', ')} CASCADE`);
  } else {
    for (const table of tables) await exec(`DROP TABLE IF EXISTS "${table.name}"`);
  }
  return tables;
}
