import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

// Runs on SQLite by default. entries-postgres.test.js runs this file against a throwaway PostgreSQL database too.
const directory = await mkdtemp(path.join(os.tmpdir(), 'inventory-cli-'));
if (process.env.TEST_DB_MODE === 'postgres') {
  const url = new URL(process.env.TEST_POSTGRES_DB_URL);
  process.env.DB_TYPE = 'postgres';
  process.env.DB_HOST = url.hostname;
  process.env.DB_PORT = url.port || '5432';
  process.env.DB_USER = decodeURIComponent(url.username);
  process.env.DB_PASSWORD = decodeURIComponent(url.password);
  process.env.DB_NAME = url.pathname.slice(1);
  process.env.DB_SSL = 'disable';
} else {
  process.env.DB_TYPE = 'sqlite';
  process.env.DB_FILE = path.join(directory, 'inventory.db');
}

const { initializeDatabase, closeDatabase, query, exec, isPostgresDB } = await import('../db.js');
const { runCli } = await import('../cli.js');

const file = path.join(directory, 'backup.json');
const run = async (...argv) => {
  const lines = [];
  const code = await runCli(argv, { out: (line) => lines.push(line) });
  return { code, text: lines.join('\n') };
};
const count = async (table) => Number((await query(`SELECT COUNT(*) AS n FROM ${table}`))[0].n);
const p = (n) => (isPostgresDB() ? `$${n}` : '?');

before(async () => { await initializeDatabase(); });
after(async () => { await closeDatabase(); });

test('commands: usage, status of an empty database, unknown commands', async () => {
  assert.equal((await run()).code, 0);
  const unknown = await run('explode');
  assert.equal(unknown.code, 1);
  assert.match(unknown.text, /Usage/);
  const status = await run('status');
  assert.equal(status.code, 0);
  assert.match(status.text, /No tables/);
});

test('migrate, backup, cleanup, restore and merge', async () => {
  assert.match((await run('migrate')).text, /up to date/);
  assert.match((await run('migrate', '--force')).text, /up to date/);
  assert.match((await run('status')).text, /entries/);

  const [location, container, category, field, entry] = [1, 2, 3, 4, 5].map(() => randomUUID());
  await exec(`INSERT INTO locations (id, shelf_code, location) VALUES (${p(1)}, ${p(2)}, ${p(3)})`, [location, 'S1', 'Garage']);
  await exec(`INSERT INTO containers (id, shelf_id, storage_id, box_name) VALUES (${p(1)}, ${p(2)}, ${p(3)}, ${p(4)})`, [container, location, 'C1', 'Red box']);
  await exec(`INSERT INTO categories (id, name, sort_order) VALUES (${p(1)}, ${p(2)}, ${p(3)})`, [category, 'Tools', 99]);
  await exec(`INSERT INTO category_fields (id, category_id, key, label, type) VALUES (${p(1)}, ${p(2)}, ${p(3)}, ${p(4)}, ${p(5)})`, [field, category, 'brand', 'Brand', 'text']);
  await exec(`INSERT INTO entries (id, category_id, container_id, quantity, notes) VALUES (${p(1)}, ${p(2)}, ${p(3)}, ${p(4)}, ${p(5)})`, [entry, category, container, 2, 'sharp']);
  await exec(`INSERT INTO entry_values (entry_id, field_id, text_value) VALUES (${p(1)}, ${p(2)}, ${p(3)})`, [entry, field, 'Bosch']);

  assert.equal((await run('backup')).code, 1);
  assert.match((await run('backup', file)).text, /Backup written/);

  // cleanup: a preview first, then both flags are required
  for (const flags of [[], ['--force'], ['--this-is-destructive']]) {
    const preview = await run('cleanup', ...flags);
    assert.match(preview.text, /Nothing was dropped/);
    assert.equal(await count('entries'), 1);
  }
  assert.match((await run('cleanup', '--force', '--this-is-destructive')).text, /Dropped/);
  assert.match((await run('status')).text, /No tables/);

  // restore needs --force, a real file and a valid backup
  assert.match((await run('restore', file)).text, /--force/);
  assert.equal((await run('restore')).code, 1);
  assert.equal((await run('restore', path.join(directory, 'missing.json'), '--force')).code, 1);
  await writeFile(path.join(directory, 'bad.json'), 'nope');
  assert.match((await run('restore', path.join(directory, 'bad.json'), '--force')).text, /not a valid/);
  const restored = await run('restore', file, '--force');
  assert.match(restored.text, /entries\s+1/);
  assert.equal(await count('entries'), 1);
  assert.equal((await query('SELECT text_value FROM entry_values'))[0].text_value, 'Bosch');

  // merging the same backup again adds nothing
  const again = await run('merge', file);
  assert.match(again.text, /entries\s+0/);
  assert.match(again.text, /skippedEntries\s+1/);
  assert.equal(await count('entries'), 1);

  // a backup with something new: category, field, option, container and items
  const backup = JSON.parse(await readFile(file, 'utf8'));
  const t = backup.tables;
  const tools = t.categories.find((row) => row.name === 'Tools');
  const brand = t.category_fields.find((row) => row.key === 'brand' && row.category_id === tools.id);
  const first = t.entries.find((row) => row.category_id === tools.id);
  const firstValue = t.entry_values.find((row) => row.entry_id === first.id);
  const newLocation = randomUUID();
  const newContainer = randomUUID();
  const newCategory = randomUUID();
  const newField = randomUUID();
  const clashingField = randomUUID();
  const newEntry = randomUUID();
  const sameCategoryEntry = randomUUID();
  t.locations.push({ ...t.locations.find((row) => row.shelf_code === 'S1'), id: newLocation, shelf_code: 'S2' });
  t.containers.push({ ...t.containers.find((row) => row.storage_id === 'C1'), id: newContainer, shelf_id: newLocation, storage_id: 'C2' });
  t.categories.push({ ...tools, id: newCategory, name: 'Garden', legacy_key: null });
  t.category_fields.push({ ...brand, id: newField, category_id: newCategory, key: 'kind', type: 'dropdown' });
  // a field whose key exists in "Tools" but with another type: its values are skipped
  t.category_fields.push({ ...brand, id: clashingField, key: 'brand', type: 'integer' });
  t.category_field_options.push({ id: randomUUID(), field_id: newField, value: 'Spade', sort_order: 0 });
  t.entries.push({ ...first, id: newEntry, category_id: newCategory, container_id: newContainer, notes: 'new' });
  t.entries.push({ ...first, id: sameCategoryEntry, notes: 'same category' });
  t.entry_values.push({ ...firstValue, entry_id: newEntry, field_id: newField, text_value: 'Spade' });
  t.entry_values.push({ ...firstValue, entry_id: sameCategoryEntry, field_id: clashingField, text_value: 'x' });
  await writeFile(file, JSON.stringify(backup));

  const categoriesBefore = await count('categories');
  const dry = await run('merge', file, '--dry-run');
  assert.match(dry.text, /Dry run/);
  assert.match(dry.text, /categories\s+1/);
  assert.equal(await count('entries'), 1);

  const merged = await run('merge', file);
  assert.match(merged.text, /Merged/);
  assert.match(merged.text, /locations\s+1/);
  assert.match(merged.text, /containers\s+1/);
  assert.match(merged.text, /fields\s+1/);
  assert.match(merged.text, /options\s+1/);
  assert.match(merged.text, /entries\s+2/);
  assert.match(merged.text, /skippedValues\s+1/);
  assert.equal(await count('entries'), 3);
  assert.equal(await count('categories'), categoriesBefore + 1);
  assert.equal(await count('entry_values'), 2);
  assert.equal((await query('SELECT value FROM category_field_options'))[0].value, 'Spade');

  // everything is there now, so a second merge changes nothing
  const second = await run('merge', file);
  assert.match(second.text, /categories\s+0/);
  assert.match(second.text, /entries\s+0/);
  assert.equal(await count('entries'), 3);
  assert.equal((await run('merge')).code, 1);

  // A Name field with another key is the same Name field: it is not added as a second core field
  await run('backup', file);
  const renamed = JSON.parse(await readFile(file, 'utf8'));
  const core = renamed.tables.category_fields.find((row) => row.category_id === tools.id && (row.is_core === true || Number(row.is_core) === 1));
  const incomingCore = randomUUID();
  const hammer = randomUUID();
  renamed.tables.category_fields = renamed.tables.category_fields.filter((row) => row.id !== core.id);
  renamed.tables.entry_values = renamed.tables.entry_values.filter((row) => row.field_id !== core.id);
  renamed.tables.category_fields.push({ ...core, id: incomingCore, key: 'item_name_2' });
  renamed.tables.entries.push({ ...first, id: hammer, notes: 'hammer' });
  renamed.tables.entry_values.push({ entry_id: hammer, field_id: incomingCore, text_value: 'Hammer', number_value: null, date_value: null, bool_value: null });
  await writeFile(file, JSON.stringify(renamed));
  assert.match((await run('merge', file)).text, /fields\s+0/);
  const coreFields = await query(`SELECT id FROM category_fields WHERE category_id = ${p(1)} AND is_core = ${isPostgresDB() ? 'TRUE' : '1'}`, [tools.id]);
  assert.equal(coreFields.length, 1);
  const stored = await query(`SELECT text_value FROM entry_values WHERE entry_id = ${p(1)} AND field_id = ${p(2)}`, [hammer, coreFields[0].id]);
  assert.equal(stored[0].text_value, 'Hammer');
});

test('merge refuses a 1.x backup', async () => {
  const backup = JSON.parse(await readFile(file, 'utf8'));
  for (const table of ['category_fields', 'category_field_options', 'entries', 'entry_values']) delete backup.tables[table];
  await writeFile(file, JSON.stringify(backup));
  const result = await run('merge', file);
  assert.equal(result.code, 1);
  assert.match(result.text, /1\.x backup/);
});
