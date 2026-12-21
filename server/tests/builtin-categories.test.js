import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

// Runs on SQLite by default. builtin-categories-postgres.test.js runs this same file against a throwaway PostgreSQL database.
const directory = await mkdtemp(path.join(os.tmpdir(), 'inventory-builtin-'));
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

const { initializeDatabase, closeDatabase, query, queryOne, exec, isPostgresDB } = await import('../db.js');
const { runMigrations } = await import('../migrations/run.js');
const { BUILT_IN_CATEGORIES, COPIED_MARKER, legacyRowIds, migrateBuiltInCategories } = await import('../migrations/builtinCategories.js');
const { Entry, CategoryField } = await import('../models/customCategories.js');
const { Category } = await import('../models/index.js');
const { v4: uuid } = await import('uuid');

const ids = {
  shelf: uuid(), box: uuid(),
  screw: uuid(), nut: uuid(), washer: uuid(), wbBearing: uuid(), oldBearing: uuid(), rc: uuid(), oil: uuid(),
  battery: uuid(), other: uuid(), generic: uuid(), genericPlain: uuid(), cable: uuid(), danglingBox: uuid()
};

const mark = (index) => (isPostgresDB() ? `$${index}` : '?');
const insert = (table, row) => {
  const columns = Object.keys(row);
  return exec(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((_, index) => mark(index + 1)).join(', ')})`,
    columns.map((column) => row[column])
  );
};

// The old rows are copied once; this makes the next start copy again, as on a database that was never migrated
async function rerun() {
  await exec(`DELETE FROM app_settings WHERE key = ${mark(1)}`, [COPIED_MARKER]);
  await runMigrations();
}

async function categoryId(name) {
  return (await queryOne(`SELECT id FROM categories WHERE name = ${mark(1)}`, [name])).id;
}

async function entryOf(id) {
  const [entry] = await Entry.getAll({ search: undefined }).then((all) => all.filter((item) => item.id === id));
  return entry;
}

before(async () => {
  await initializeDatabase();
  await runMigrations(); // an empty database: categories and fields only
});

after(async () => {
  await closeDatabase();
  await rm(directory, { recursive: true });
});

test('a fresh database gets the built-in categories with their fields and options', async () => {
  const categories = await query('SELECT * FROM categories WHERE legacy_key IS NOT NULL ORDER BY name');
  assert.deepEqual(
    categories.map((category) => [category.legacy_key, category.name, category.emoji]).sort(),
    BUILT_IN_CATEGORIES.map((spec) => [spec.legacy_key, spec.name, spec.emoji]).sort()
  );
  const batteries = await CategoryField.listForCategory(await categoryId('Batteries'));
  assert.deepEqual(batteries.map((field) => field.key), ['size', 'company', 'model', 'type', 'expiration_date', 'mah', 'rechargeable']);
  const expiry = batteries.find((field) => field.key === 'expiration_date');
  assert.deepEqual([expiry.type, expiry.yellow_days, expiry.red_days], ['expiry', 90, 0]);
  assert.deepEqual(batteries.filter((field) => field.is_important).map((field) => field.key), ['company', 'model']);
  assert.equal(await queryOne('SELECT COUNT(*) AS count FROM entries').then((row) => Number(row.count)), 0);
  // Optional fields are only added once a row has data
  const rc = await CategoryField.listForCategory(await categoryId('RC Parts'));
  assert.deepEqual(rc.map((field) => field.key), ['company', 'model', 'item_code']);
});

test('old rows become entries that keep their id, container, quantity and notes', async () => {
  await insert('shelves', { id: ids.shelf, shelf_code: 'S1', location: 'Garage' });
  await insert('boxes', { id: ids.box, shelf_id: ids.shelf, storage_id: 'BX-1', box_name: 'Small parts' });
  await insert('catalog_enums', { id: uuid(), enum_type: 'screw_size', value: 'M3' });
  await insert('catalog_enums', { id: uuid(), enum_type: 'screw_size', value: 'M4' });
  await insert('catalog_enums', { id: uuid(), enum_type: 'battery_company', value: 'Duracell' });

  await insert('screws', { id: ids.screw, name: 'M3 20mm', size: 'M3', length: '20', head_type: 'Button', drive_type: 'Hex', color: 'Black', quantity: 40, notes: 'box of 50', box_id: ids.box });
  await insert('nuts', { id: ids.nut, name: 'M3 nut', size: 'M3', type: 'Nyloc', color: 'Zinc', has_washer: isPostgresDB() ? true : 1, quantity: 7, box_id: ids.box });
  await insert('washers_bearings', { id: ids.washer, category: 'Washer', name: '6x2.5', inner_diameter: 6, outer_diameter: 12.5, thickness: 0.5, subtype: 'Flat', material: 'Steel', quantity: 100 });
  await insert('washers_bearings', { id: ids.wbBearing, category: 'Bearing', name: '6801RS', inner_diameter: 12, outer_diameter: 21, thickness: 5, subtype: 'Sealed', quantity: 4, box_id: ids.box });
  await insert('bearings', { id: ids.oldBearing, name: 'F695', type: 'Flanged', id_inner: 5, od: 13, width: 4, flanged: isPostgresDB() ? true : 1, quantity: 2 });
  await insert('rc_parts', { id: ids.rc, name: 'Servo saver', company: 'Traxxas', model: 'Slash', item_code: '2745', quantity: 1 });
  await insert('oil_pastes', { id: ids.oil, name: 'x', company: 'Tamiya', type: 'Grease', characteristic: 'Graphite', quantity: 2 });
  await insert('batteries', { id: ids.battery, size: 'AA', company: 'Duracell', model: 'Plus', type: 'Alkaline', expiration_date: '2027-03-01', mah: 2000, rechargeable: isPostgresDB() ? false : 0, quantity: 12, box_id: isPostgresDB() ? null : ids.danglingBox });
  await insert('other_items', { id: ids.other, item_type: 'Tool', name: 'Tweezers', size: 'S', company: 'ESD', quantity: 1 });
  await insert('items', { id: ids.generic, name: 'Old thing', item_type: 'Gadget', quantity: 3, notes: 'kept as notes', parameters: JSON.stringify({ color: 'red' }) });
  await insert('items', { id: ids.genericPlain, name: 'Plain thing', item_type: 'Gadget', quantity: 1, parameters: '{}' });
  await insert('cables', { id: ids.cable, name: 'Charger', cable_type: 'USB', end_a: 'USB-A', end_b: 'USB-C', length: '1m', gauge: '24AWG', quantity: 5 });

  await rerun();

  const screw = await entryOf(ids.screw);
  assert.equal(screw.category_name, 'Screws');
  assert.deepEqual([screw.quantity, screw.notes, screw.container_id, screw.storage_id], [40, 'box of 50', ids.box, 'BX-1']);
  assert.deepEqual(
    [screw.values.size, screw.values.length, screw.values.head_type, screw.values.drive_type, screw.values.color, screw.values.thread_type],
    ['M3', '20', 'Button', 'Hex', 'Black', undefined].map((value) => value ?? null)
  );

  const nut = await entryOf(ids.nut);
  assert.equal(nut.values.has_washer, true);
  assert.equal(nut.category_name, 'Nuts');

  const washer = await entryOf(ids.washer);
  assert.equal(washer.category_name, 'Washers');
  assert.deepEqual([washer.values.name, washer.values.inner_diameter, washer.values.outer_diameter, washer.values.thickness, washer.values.subtype, washer.values.material], ['6x2.5', 6, 12.5, 0.5, 'Flat', 'Steel']);

  const bearing = await entryOf(ids.wbBearing);
  assert.equal(bearing.category_name, 'Bearings');
  assert.equal(bearing.values.name, '6801RS');
  assert.equal(bearing.values.flanged, false);

  const oldBearing = await entryOf(ids.oldBearing);
  assert.equal(oldBearing.category_name, 'Bearings');
  assert.deepEqual([oldBearing.values.inner_diameter, oldBearing.values.outer_diameter, oldBearing.values.thickness, oldBearing.values.subtype, oldBearing.values.flanged], [5, 13, 4, 'Flanged', true]);

  const rc = await entryOf(ids.rc);
  assert.deepEqual([rc.values.company, rc.values.model, rc.values.item_code, rc.values.name], ['Traxxas', 'Slash', '2745', 'Servo saver']);

  const oil = await entryOf(ids.oil);
  assert.deepEqual([oil.values.company, oil.values.type, oil.values.characteristic], ['Tamiya', 'Grease', 'Graphite']);

  const battery = await entryOf(ids.battery);
  assert.deepEqual([battery.values.expiration_date, battery.values.mah, battery.values.rechargeable, battery.values.size], ['2027-03-01', 2000, false, 'AA']);
  // A box that no longer exists is not carried over
  assert.equal(battery.container_id, null);

  const other = await entryOf(ids.other);
  assert.deepEqual([other.values.item_type, other.values.name, other.values.size, other.values.company], ['Tool', 'Tweezers', 'S', 'ESD']);

  const generic = await entryOf(ids.generic);
  assert.equal(generic.category_name, 'Other Items');
  assert.deepEqual([generic.values.item_type, generic.values.name, generic.notes, generic.quantity], ['Gadget', 'Old thing', 'kept as notes', 3]);
  assert.equal(generic.values.old_parameters, '{"color":"red"}');
  assert.equal((await entryOf(ids.genericPlain)).values.old_parameters, null);

  const cable = await entryOf(ids.cable);
  assert.deepEqual([cable.values.cable_type, cable.values.end_a, cable.values.end_b, cable.values.length, cable.values.gauge], ['USB', 'USB-A', 'USB-C', '1m', '24AWG']);
});

test('dropdown options come from the catalog and from the values already stored', async () => {
  const sizes = (await CategoryField.listForCategory(await categoryId('Screws'))).find((field) => field.key === 'size');
  assert.deepEqual(sizes.options.map((option) => option.value), ['M3', 'M4']);
  const types = (await CategoryField.listForCategory(await categoryId('Washers'))).find((field) => field.key === 'subtype');
  assert.deepEqual(types.options.map((option) => option.value), ['Flat']);
  const companies = (await CategoryField.listForCategory(await categoryId('Batteries'))).find((field) => field.key === 'company');
  assert.deepEqual(companies.options.map((option) => option.value), ['Duracell']);
  // The old-parameters field exists now that a row has data, and the RC part name too
  assert.ok((await CategoryField.listForCategory(await categoryId('Other Items'))).some((field) => field.key === 'old_parameters'));
  assert.ok((await CategoryField.listForCategory(await categoryId('RC Parts'))).some((field) => field.key === 'name'));
});

test('the old rows are copied once: later edits, deletes and old-table changes are not undone or followed', async () => {
  const count = async () => Number((await queryOne('SELECT COUNT(*) AS count FROM entries')).count);
  const before = await count();
  assert.equal(before, 12);
  assert.ok(await queryOne(`SELECT value FROM app_settings WHERE key = ${mark(1)}`, [COPIED_MARKER]));
  await runMigrations();
  assert.equal(await count(), before);

  // Changes in the old tables are not followed
  await exec(`UPDATE screws SET quantity = 55 WHERE id = ${mark(1)}`, [ids.screw]);
  await exec(`DELETE FROM nuts WHERE id = ${mark(1)}`, [ids.nut]);
  await runMigrations();
  assert.equal((await entryOf(ids.screw)).quantity, 40);
  assert.ok(await entryOf(ids.nut));

  // An entry deleted in the new system does not come back at the next start
  await Entry.delete(ids.nut);
  await runMigrations();
  assert.equal(await entryOf(ids.nut), undefined);
  assert.equal(await count(), before - 1);

  // A forced copy brings back only what has no entry yet and keeps what was edited
  await Entry.update(ids.screw, { quantity: 41 });
  await Entry.delete(ids.rc);
  await migrateBuiltInCategories({ force: true });
  assert.equal(await count(), before - 1); // the rc part is back; the nut's old row is gone
  assert.ok(await entryOf(ids.rc));
  assert.equal((await entryOf(ids.screw)).quantity, 41);
  assert.equal(Number((await queryOne('SELECT COUNT(*) AS count FROM screws')).count), 1);
});

test('a forced copy can skip the old rows that existed before (a spreadsheet import must not bring deleted entries back)', async () => {
  const known = await legacyRowIds();
  assert.ok(known.has(ids.rc) && known.has(ids.screw));
  await Entry.delete(ids.rc);
  await migrateBuiltInCategories({ force: true, skipIds: known });
  assert.equal(await entryOf(ids.rc), undefined);
  await migrateBuiltInCategories({ force: true, skipIds: new Set([ids.screw]) });
  assert.ok(await entryOf(ids.rc));
});

test('fields and options edited after the migration are not changed by it', async () => {
  const screws = await categoryId('Screws');
  const field = (await CategoryField.listForCategory(screws)).find((item) => item.key === 'length');
  await exec(`UPDATE category_fields SET label = ${mark(1)}, is_important = ${mark(2)} WHERE id = ${mark(3)}`, ['Length (mm)', isPostgresDB() ? false : 0, field.id]);
  await rerun();
  const after = (await CategoryField.listForCategory(screws)).find((item) => item.key === 'length');
  assert.deepEqual([after.label, after.is_important], ['Length (mm)', false]);
});

test('a category with the built-in name that holds the user\'s own fields is left alone', async () => {
  await exec(`DELETE FROM entries WHERE id = ${mark(1)}`, [ids.cable]);
  await exec(`DELETE FROM categories WHERE legacy_key = ${mark(1)}`, ['cables']);
  const own = await Category.create('Cables', '🧵');
  await CategoryField.create(own.id, { label: 'Thread', type: 'text' });
  await rerun();
  const rows = await query(`SELECT id, name, legacy_key FROM categories WHERE name LIKE ${mark(1)} ORDER BY name`, ['Cables%']);
  assert.deepEqual(rows.map((row) => row.name), ['Cables', 'Cables (built-in)']);
  assert.equal(rows.find((row) => row.name === 'Cables').legacy_key, null);
  assert.equal(rows.find((row) => row.name === 'Cables (built-in)').legacy_key, 'cables');
  assert.equal((await entryOf(ids.cable)).category_name, 'Cables (built-in)');
});

test('an empty category of the same name is adopted instead of duplicated', async () => {
  await exec(`DELETE FROM category_fields WHERE category_id IN (SELECT id FROM categories WHERE legacy_key = ${mark(1)})`, ['nuts']);
  await exec(`UPDATE categories SET legacy_key = NULL, emoji = NULL WHERE name = ${mark(1)}`, ['Nuts']);
  const before = await categoryId('Nuts');
  await rerun();
  assert.equal(await categoryId('Nuts'), before);
  assert.equal((await queryOne(`SELECT emoji FROM categories WHERE id = ${mark(1)}`, [before])).emoji, '⚙️');
});

test('parameters of a generic item survive when an earlier migration copied it to other_items under the same id', async () => {
  const id = uuid();
  await insert('other_items', { id, item_type: 'Gadget', name: 'Copied thing', quantity: 1 });
  await insert('items', { id, name: 'Copied thing', item_type: 'Other Items', quantity: 1, parameters: JSON.stringify({ voltage: '5V' }) });
  await rerun();
  const entry = await entryOf(id);
  assert.equal(entry.values.old_parameters, '{"voltage":"5V"}');
  assert.equal(await queryOne(`SELECT COUNT(*) AS count FROM entries WHERE id = ${mark(1)}`, [id]).then((row) => Number(row.count)), 1);
});

test('long old text is kept in full', async () => {
  const id = uuid();
  const long = 'x'.repeat(3000);
  await insert('oil_pastes', { id, company: 'Tamiya', type: 'Grease', characteristic: long, quantity: 1 });
  await rerun();
  const value = await queryOne(
    `SELECT v.text_value FROM entry_values v JOIN category_fields f ON f.id = v.field_id WHERE v.entry_id = ${mark(1)} AND f.key = 'characteristic'`,
    [id]
  );
  assert.equal(value.text_value.length, 3000);
});

test('a field whose type was changed does not break the migration', async () => {
  const sizeField = (await CategoryField.listForCategory(await categoryId('Nuts'))).find((field) => field.key === 'size');
  await exec(`DELETE FROM entry_values WHERE field_id = ${mark(1)}`, [sizeField.id]);
  await exec(`UPDATE category_fields SET type = 'integer' WHERE id = ${mark(1)}`, [sizeField.id]);
  await insert('nuts', { id: uuid(), size: 'M3', type: 'Nyloc', quantity: 1 });
  await rerun();
  assert.equal(Number((await queryOne(`SELECT COUNT(*) AS count FROM entry_values WHERE field_id = ${mark(1)}`, [sizeField.id])).count), 0);
});

test('long migrated text can be saved again with the rest of the entry', async () => {
  const id = uuid();
  await insert('oil_pastes', { id, company: 'Tamiya', type: 'Grease', characteristic: 'y'.repeat(3000), quantity: 1 });
  await rerun();
  const entry = await entryOf(id);
  const updated = await Entry.update(id, { quantity: 4, values: entry.values });
  assert.equal(updated.quantity, 4);
  assert.equal(updated.values.characteristic.length, 3000);
  // A changed value is still held to the limit
  await assert.rejects(Entry.update(id, { values: { characteristic: 'z'.repeat(3001) } }), /at most 2000/);
});

test('a failed read of an old table leaves the existing entries intact', async () => {
  const before = Number((await queryOne('SELECT COUNT(*) AS count FROM entries')).count);
  assert.ok(before > 0);
  await exec('ALTER TABLE cables RENAME TO cables_gone');
  try {
    await assert.rejects(migrateBuiltInCategories());
  } finally {
    await exec('ALTER TABLE cables_gone RENAME TO cables');
  }
  assert.equal(Number((await queryOne('SELECT COUNT(*) AS count FROM entries')).count), before);
});

test('the first run rebuilds the entries from the old tables: changes and deletes made there since the last start are kept', async () => {
  const keep = uuid();
  const gone = uuid();
  await insert('screws', { id: keep, size: 'M5', quantity: 1 });
  await insert('screws', { id: gone, size: 'M6', quantity: 1 });
  await rerun();
  assert.equal((await entryOf(keep)).quantity, 1);

  // Edited and deleted in the old screens, while an older beta copied only at start
  await exec(`UPDATE screws SET quantity = 9, size = 'M7' WHERE id = ${mark(1)}`, [keep]);
  await exec(`DELETE FROM screws WHERE id = ${mark(1)}`, [gone]);
  await rerun();
  const kept = await entryOf(keep);
  assert.deepEqual([kept.quantity, kept.values.size], [9, 'M7']);
  assert.equal(await entryOf(gone), undefined);
});

test('a rebuild brings the entries back in line with the old tables even after the first copy', async () => {
  const id = uuid();
  await insert('nuts', { id, size: 'M8', quantity: 3 });
  await runMigrations(); // the marker is set: the new row is not copied
  assert.equal(await entryOf(id), undefined);
  await migrateBuiltInCategories({ rebuild: true });
  assert.equal((await entryOf(id)).quantity, 3);
  await exec(`DELETE FROM nuts WHERE id = ${mark(1)}`, [id]);
  await migrateBuiltInCategories({ rebuild: true });
  assert.equal(await entryOf(id), undefined);
});
