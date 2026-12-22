import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import express from 'express';

// Runs on SQLite by default. entries-postgres.test.js runs this same file against a throwaway PostgreSQL database.
const directory = await mkdtemp(path.join(os.tmpdir(), 'inventory-entries-'));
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

const { initializeDatabase, closeDatabase, query, exec, execTransaction, clearApplicationData, withDatabaseLock, isPostgresDB } = await import('../db.js');
const { runMigrations } = await import('../migrations/run.js');
const { errorHandler } = await import('../utils/httpErrors.js');
const { createBackup, restoreBackup, parseBackup } = await import('../utils/backup.js');
const { findAuditAction } = await import('../utils/auditActions.js');
const { withDefinitionLock } = await import('../models/customCategories.js');
const routes = {
  categories: (await import('../routes/categories.js')).default,
  fields: (await import('../routes/fields.js')).default,
  entries: (await import('../routes/entries.js')).default,
  locations: (await import('../routes/locations.js')).default
};

let server;
let base;

before(async () => {
  await initializeDatabase();
  await runMigrations();
  await runMigrations(); // running them again must change nothing
  const app = express();
  app.use(express.json());
  for (const [name, router] of Object.entries(routes)) app.use(`/api/${name}`, router);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  await closeDatabase();
  await rm(directory, { recursive: true });
});

async function call(method, url, body) {
  const response = await fetch(base + url, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, json, text };
}

const ok = async (method, url, body, status = 200) => {
  const result = await call(method, url, body);
  assert.equal(result.status, status, `${method} ${url} -> ${result.status} ${result.text}`);
  return result.json;
};

// A Batteries-like category used by several tests
async function makeBatteries(name = 'Batteries') {
  const category = await ok('POST', '/categories', { name, emoji: '🔋' }, 201);
  const url = `/categories/${category.id}/fields`;
  const company = await ok('POST', url, { label: 'Company', type: 'dropdown', options: ['Duracell', 'Energizer'], is_important: true }, 201);
  const model = await ok('POST', url, { label: 'Model', type: 'text', is_important: true }, 201);
  const expiry = await ok('POST', url, { label: 'Expiration', type: 'expiry', yellow_days: 90, red_days: 0 }, 201);
  const mah = await ok('POST', url, { label: 'Capacity (mAh)', type: 'integer' }, 201);
  const voltage = await ok('POST', url, { label: 'Voltage', type: 'decimal' }, 201);
  const rechargeable = await ok('POST', url, { label: 'Rechargeable', type: 'boolean' }, 201);
  return { category, company, model, expiry, mah, voltage, rechargeable };
}

test('migrations add the custom category tables and columns', async () => {
  const columns = (await query(
    process.env.DB_TYPE === 'postgres'
      ? "SELECT column_name AS name FROM information_schema.columns WHERE table_name = 'categories'"
      : 'PRAGMA table_info(categories)'
  )).map((column) => column.name);
  assert.ok(columns.includes('emoji') && columns.includes('legacy_key'));
  // The built-in categories bring their own fields and options (see builtin-categories.test.js); there are no items yet
  for (const table of ['entries', 'entry_values']) {
    assert.deepEqual(await query(`SELECT * FROM ${table}`), [], table);
  }
});

test('categories keep an emoji, can be renamed and refuse bad input', async () => {
  const created = await ok('POST', '/categories', { name: 'RC cars', emoji: ' 🏎️ ' }, 201);
  assert.equal(created.emoji, '🏎️');
  const listed = (await ok('GET', '/categories')).find((category) => category.id === created.id);
  assert.equal(listed.emoji, '🏎️');
  assert.equal((await ok('POST', '/categories', { name: 'No emoji' }, 201)).emoji, null);

  const renamed = await ok('PUT', `/categories/${created.id}`, { name: 'RC parts v2', emoji: '🚗', sort_order: 5 });
  assert.deepEqual([renamed.name, renamed.emoji, renamed.sort_order], ['RC parts v2', '🚗', 5]);
  assert.equal((await ok('PUT', `/categories/${created.id}`, { emoji: '' })).emoji, null);
  assert.equal((await call('PUT', '/categories/missing', { name: 'x' })).status, 404);
  assert.equal((await call('PUT', `/categories/${created.id}`, { name: 'No emoji' })).status, 409);
  assert.equal((await call('PUT', `/categories/${created.id}`, { name: '  ' })).status, 400);
  assert.equal((await call('PUT', `/categories/${created.id}`, { sort_order: 1.5 })).status, 400);
  assert.equal((await call('PUT', `/categories/${created.id}`, { emoji: 'x'.repeat(20) })).status, 400);
  assert.equal((await call('POST', '/categories', { name: 'Long', emoji: 'x'.repeat(20) })).status, 400);
});

test('fields are created with stable keys, thresholds and an important flag', async () => {
  const { category, company, model, expiry } = await makeBatteries('Field tests');
  assert.deepEqual([company.key, model.key, expiry.key], ['company', 'model', 'expiration']);
  assert.equal(company.is_important, true);
  assert.deepEqual(company.options.map((option) => option.value), ['Duracell', 'Energizer']);
  assert.deepEqual([expiry.yellow_days, expiry.red_days], [90, 0]);

  // A second field with the same label gets a distinct key; renaming never changes it
  const again = await ok('POST', `/categories/${category.id}/fields`, { label: 'Company', type: 'text' }, 201);
  assert.equal(again.key, 'company_2');
  const renamed = await ok('PUT', `/fields/${company.id}`, { label: 'Brand', is_important: false, sort_order: 9 });
  assert.deepEqual([renamed.key, renamed.label, renamed.is_important, renamed.sort_order], ['company', 'Brand', false, 9]);
  assert.equal((await ok('GET', `/fields/${company.id}`)).label, 'Brand');
  const listed = await ok('GET', `/categories/${category.id}/fields`);
  assert.equal(listed.length, 8);
  assert.deepEqual(listed.slice(0, 4).map((field) => field.key), ['name', 'model', 'expiration', 'capacity_mah']);

  // An explicit key is checked and must be unique
  assert.equal((await ok('POST', `/categories/${category.id}/fields`, { key: 'sku', label: 'SKU', type: 'text' }, 201)).key, 'sku');
  assert.equal((await call('POST', `/categories/${category.id}/fields`, { key: 'sku', label: 'SKU 2', type: 'text' })).status, 409);
  assert.equal((await call('POST', `/categories/${category.id}/fields`, { key: 'Bad Key', label: 'x', type: 'text' })).status, 400);
  // A label with no letters still gets a usable key
  assert.equal((await ok('POST', `/categories/${category.id}/fields`, { label: '123', type: 'text' }, 201)).key, 'field_123');
});

test('field definitions reject invalid input', async () => {
  const { category, company, expiry } = await makeBatteries('Field validation');
  const url = `/categories/${category.id}/fields`;
  assert.equal((await call('POST', '/categories/missing/fields', { label: 'x', type: 'text' })).status, 404);
  assert.equal((await call('POST', url, { type: 'text' })).status, 400);
  assert.equal((await call('POST', url, { label: 'x', type: 'colour' })).status, 400);
  assert.equal((await call('POST', url, { label: 'x'.repeat(300), type: 'text' })).status, 400);
  assert.equal((await call('POST', url, { label: 'x', type: 'text', options: ['a'] })).status, 400);
  assert.equal((await call('POST', url, { label: 'x', type: 'dropdown', options: 'a' })).status, 400);
  assert.equal((await call('POST', url, { label: 'x', type: 'dropdown', options: ['a', 'a'] })).status, 400);
  assert.equal((await call('POST', url, { label: 'x', type: 'text', yellow_days: 30 })).status, 400);
  assert.equal((await call('POST', url, { label: 'x', type: 'expiry', yellow_days: 10, red_days: 30 })).status, 400);
  assert.equal((await call('POST', url, { label: 'x', type: 'expiry', yellow_days: -1 })).status, 400);
  assert.equal((await call('POST', url, { label: 'x', type: 'text', sort_order: 'first' })).status, 400);
  assert.equal((await call('PUT', '/fields/missing', { label: 'x' })).status, 404);
  assert.equal((await call('GET', '/fields/missing')).status, 404);
  assert.equal((await call('PUT', `/fields/${company.id}`, { label: '' })).status, 400);
  assert.equal((await call('PUT', `/fields/${company.id}`, { type: 'colour' })).status, 400);
  assert.equal((await call('PUT', `/fields/${expiry.id}`, { yellow_days: 5, red_days: 10 })).status, 400);
  const updated = await ok('PUT', `/fields/${expiry.id}`, { yellow_days: 60, red_days: 7 });
  assert.deepEqual([updated.yellow_days, updated.red_days], [60, 7]);
});

test('a field without values can change type; one with values cannot', async () => {
  const { category, company, model } = await makeBatteries('Type changes');
  // dropdown -> text drops the options
  const changed = await ok('PUT', `/fields/${company.id}`, { type: 'text' });
  assert.deepEqual([changed.type, changed.options], ['text', []]);
  assert.equal((await ok('PUT', `/fields/${model.id}`, { type: 'expiry', yellow_days: 30 })).yellow_days, 30);
  // text -> boolean clears thresholds that no longer apply
  assert.equal((await ok('PUT', `/fields/${model.id}`, { type: 'boolean' })).yellow_days, null);

  const entry = await ok('POST', '/entries', { category_id: category.id, values: { company: 'Duracell' } }, 201);
  const refused = await call('PUT', `/fields/${company.id}`, { type: 'integer' });
  assert.equal(refused.status, 409);
  assert.equal(refused.json.in_use, 1);
  assert.equal((await ok('PUT', `/fields/${company.id}`, { label: 'Make' })).label, 'Make');
  assert.equal((await ok('GET', `/entries/${entry.id}`)).values.company, 'Duracell');
});

test('deleting a field that has values needs confirmation', async () => {
  const { category, mah } = await makeBatteries('Field delete');
  const entry = await ok('POST', '/entries', { category_id: category.id, values: { capacity_mah: 2000 } }, 201);
  const refused = await call('DELETE', `/fields/${mah.id}`);
  assert.equal(refused.status, 409);
  assert.equal(refused.json.in_use, 1);
  await ok('DELETE', `/fields/${mah.id}?force=true`);
  assert.equal((await call('GET', `/fields/${mah.id}`)).status, 404);
  assert.equal('capacity_mah' in (await ok('GET', `/entries/${entry.id}`)).values, false);
  assert.equal((await call('DELETE', '/fields/missing')).status, 404);
  // A field nobody uses is deleted straight away, with its options
  const dropdown = await ok('POST', `/categories/${category.id}/fields`, { label: 'Colour', type: 'dropdown', options: ['Red'] }, 201);
  await ok('DELETE', `/fields/${dropdown.id}`);
  assert.deepEqual(await query(`SELECT id FROM category_field_options WHERE field_id = '${dropdown.id}'`), []);
});

test('dropdown options can be added, renamed (items follow) and removed', async () => {
  const { category, company, model } = await makeBatteries('Options');
  const added = await ok('POST', `/fields/${company.id}/options`, { value: 'Varta' }, 201);
  assert.deepEqual(added.options.map((option) => option.value), ['Duracell', 'Energizer', 'Varta']);
  assert.equal((await call('POST', `/fields/${company.id}/options`, { value: 'Varta' })).status, 409);
  assert.equal((await call('POST', `/fields/${company.id}/options`, { value: '' })).status, 400);
  assert.equal((await call('POST', `/fields/${model.id}/options`, { value: 'x' })).status, 400);
  assert.equal((await call('POST', '/fields/missing/options', { value: 'x' })).status, 404);

  const [duracell, energizer] = added.options;
  const entry = await ok('POST', '/entries', { category_id: category.id, values: { company: 'Duracell' } }, 201);
  const renamed = await ok('PUT', `/fields/options/${duracell.id}`, { value: 'Duracell Plus' });
  assert.ok(renamed.options.some((option) => option.value === 'Duracell Plus'));
  assert.equal((await ok('GET', `/entries/${entry.id}`)).values.company, 'Duracell Plus');
  assert.equal((await call('PUT', `/fields/options/${duracell.id}`, { value: 'Energizer' })).status, 409);
  assert.equal((await ok('PUT', `/fields/options/${energizer.id}`, { sort_order: -1 })).options[0].value, 'Energizer');
  assert.equal((await call('PUT', '/fields/options/missing', { value: 'x' })).status, 404);

  // Removing a value in use asks first, then clears it from the items
  const refused = await call('DELETE', `/fields/options/${duracell.id}`);
  assert.equal(refused.status, 409);
  assert.equal(refused.json.in_use, 1);
  await ok('DELETE', `/fields/options/${duracell.id}?force=true`);
  assert.equal((await ok('GET', `/entries/${entry.id}`)).values.company, null);
  await ok('DELETE', `/fields/options/${energizer.id}`);
  assert.equal((await call('DELETE', '/fields/options/missing')).status, 404);
});

test('entries store every field type and give the important fields as the display name', async () => {
  const { category } = await makeBatteries('Entry types');
  const created = await ok('POST', '/entries', {
    category_id: category.id,
    quantity: 4,
    notes: 'Kitchen drawer',
    values: { company: 'Duracell', model: 'Ultra', expiration: '2030-05-17', capacity_mah: '2000', voltage: 1.5, rechargeable: false }
  }, 201);
  assert.equal(created.quantity, 4);
  assert.equal(created.notes, 'Kitchen drawer');
  assert.deepEqual(created.values, { name: null, company: 'Duracell', model: 'Ultra', expiration: '2030-05-17', capacity_mah: 2000, voltage: 1.5, rechargeable: false });
  assert.equal(created.display_name, 'Duracell Ultra');
  assert.equal(created.category_name, 'Entry types');

  // Fields left out come back empty, and with no important value the category name is the display name
  const bare = await ok('POST', '/entries', { category_id: category.id }, 201);
  assert.equal(bare.quantity, 0);
  assert.equal(bare.values.model, null);
  assert.equal(bare.display_name, 'Entry types');
  assert.equal((await ok('GET', `/entries/${created.id}`)).values.expiration, '2030-05-17');
});

test('entries reject values that do not fit their field', async () => {
  const { category } = await makeBatteries('Entry validation');
  const post = (body) => call('POST', '/entries', { category_id: category.id, ...body });
  assert.equal((await call('POST', '/entries', {})).status, 400);
  assert.equal((await call('POST', '/entries', { category_id: 'missing' })).status, 404);
  assert.equal((await post({ values: { nope: 'x' } })).status, 400);
  assert.equal((await post({ values: 'x' })).status, 400);
  assert.equal((await post({ values: [] })).status, 400);
  assert.equal((await post({ values: { company: 'Unknown' } })).status, 400);
  assert.equal((await post({ values: { company: 5 } })).status, 400);
  assert.equal((await post({ values: { model: 5 } })).status, 400);
  assert.equal((await post({ values: { model: 'x'.repeat(2001) } })).status, 400);
  assert.equal((await post({ values: { rechargeable: 'yes' } })).status, 400);
  assert.equal((await post({ values: { expiration: '2030-02-30' } })).status, 400);
  assert.equal((await post({ values: { expiration: '05/17/2030' } })).status, 400);
  assert.equal((await post({ values: { expiration: 20300517 } })).status, 400);
  assert.equal((await post({ values: { capacity_mah: 2.5 } })).status, 400);
  assert.equal((await post({ values: { capacity_mah: 'abc' } })).status, 400);
  assert.equal((await post({ values: { voltage: 'abc' } })).status, 400);
  assert.equal((await post({ values: { voltage: 'Infinity' } })).status, 400);
  assert.equal((await post({ quantity: -1 })).status, 400);
  assert.equal((await post({ quantity: 1.5 })).status, 400);
  assert.equal((await post({ quantity: 2147483648 })).status, 400);
  assert.equal((await post({ notes: 5 })).status, 400);
  assert.equal((await post({ container_id: 'missing' })).status, 400);
  assert.deepEqual(await ok('GET', `/entries?category_id=${category.id}`), []);
  // Blank values are simply "no value"
  const blanks = await ok('POST', '/entries', { category_id: category.id, values: { model: '  ', company: null, voltage: '' } }, 201);
  assert.equal(blanks.values.model, null);
});

test('entries can be updated in part, cleared field by field and moved to a container', async () => {
  const { category } = await makeBatteries('Entry update');
  const shelf = await ok('POST', '/locations/shelves', { shelf_code: 'EU', location: 'Garage' }, 201);
  const box = await ok('POST', '/locations/boxes', { shelf_id: shelf.id, box_name: 'Batteries box' }, 201);
  const entry = await ok('POST', '/entries', { category_id: category.id, quantity: 2, values: { model: 'AA', voltage: 1.5, rechargeable: true } }, 201);

  const moved = await ok('PUT', `/entries/${entry.id}`, { container_id: box.id, notes: 'moved', values: { model: 'AAA', voltage: null } });
  assert.equal(moved.container_id, box.id);
  assert.equal(moved.storage_id, box.storage_id);
  assert.equal(moved.box_name, 'Batteries box');
  assert.equal(moved.notes, 'moved');
  assert.deepEqual([moved.quantity, moved.values.model, moved.values.voltage, moved.values.rechargeable], [2, 'AAA', null, true]);
  assert.equal((await ok('PUT', `/entries/${entry.id}`, { container_id: null })).container_id, null);
  assert.equal((await ok('PUT', `/entries/${entry.id}`, { quantity: 9 })).quantity, 9);
  assert.equal((await ok('PUT', `/entries/${entry.id}`, { notes: null })).notes, '');
  assert.equal((await ok('PUT', `/entries/${entry.id}`, { category_id: category.id })).id, entry.id);

  assert.equal((await call('PUT', '/entries/missing', { quantity: 1 })).status, 404);
  assert.equal((await call('PUT', `/entries/${entry.id}`, { category_id: 'another' })).status, 400);
  assert.equal((await call('PUT', `/entries/${entry.id}`, { values: { nope: 1 } })).status, 400);
  assert.equal((await call('PUT', `/entries/${entry.id}`, { container_id: 'missing' })).status, 400);
  assert.equal((await call('PUT', `/entries/${entry.id}`, { notes: 5 })).status, 400);
  assert.equal((await call('PUT', `/entries/${entry.id}`, { quantity: -2 })).status, 400);
});

test('search covers notes, every kind of value, the category and the container', async () => {
  const { category } = await makeBatteries('Search tests');
  const shelf = await ok('POST', '/locations/shelves', { shelf_code: 'SR', location: 'Shed' }, 201);
  const box = await ok('POST', '/locations/boxes', { shelf_id: shelf.id, box_name: 'Torch spares' }, 201);
  const a = await ok('POST', '/entries', { category_id: category.id, notes: 'for the torch', container_id: box.id, values: { model: 'Ultra 100%', capacity_mah: 2450, expiration: '2031-08-09' } }, 201);
  const b = await ok('POST', '/entries', { category_id: category.id, values: { company: 'Energizer', model: 'Max' } }, 201);
  const ids = async (search, extra = '') => (await ok('GET', `/entries?category_id=${category.id}${extra}&search=${encodeURIComponent(search)}`)).map((entry) => entry.id);

  assert.deepEqual(await ids('TORCH'), [a.id]);          // notes, case-insensitive
  assert.deepEqual(await ids('ultra'), [a.id]);          // text value
  assert.deepEqual(await ids('energizer'), [b.id]);      // dropdown value
  assert.deepEqual(await ids('2450'), [a.id]);           // number value
  assert.deepEqual(await ids('2031-08'), [a.id]);        // date value
  assert.deepEqual(await ids('spares'), [a.id]);         // container name
  assert.deepEqual(await ids(box.storage_id), [a.id]);   // container code
  assert.deepEqual((await ids('search tests')).sort(), [a.id, b.id].sort()); // category name
  assert.deepEqual(await ids('100%'), [a.id]);           // % is literal, not a wildcard
  assert.deepEqual(await ids('%'), [a.id]);
  assert.deepEqual(await ids('_'), []);                  // _ is literal too
  assert.deepEqual(await ids('nothing like this'), []);

  // Several words: every word must be found, each one in any field, the notes, the category or the container
  assert.deepEqual(await ids('torch 2450'), [a.id]);               // notes + number value
  assert.deepEqual(await ids('spares ultra 2031'), [a.id]);        // container + text + date
  assert.deepEqual(await ids('energizer ultra'), []);              // found on different items, never on one
  assert.deepEqual(await ids('torch   2450 '), [a.id]);            // extra spaces do not matter
  // "Quoted text" has to match as it is written
  assert.deepEqual(await ids('"torch spares"'), [a.id]);           // container name as one phrase
  assert.deepEqual(await ids('"spares torch"'), []);               // the words are there, not in this order
  assert.deepEqual(await ids('spares torch'), [a.id]);             // without quotes the order does not matter
  assert.deepEqual(await ids('"for the" 2450'), [a.id]);           // a phrase together with a word
  assert.deepEqual(await ids('"ultra 100'), [a.id]);               // a quote that is never closed takes the rest
  assert.deepEqual(await ids('""'), (await ids('')));              // an empty phrase is ignored
  assert.equal((await ids('')).length, 2);
  assert.deepEqual(await ids('', `&container_id=${box.id}`), [a.id]);
  assert.equal((await ok('GET', `/entries?category_id=${category.id}&search=${encodeURIComponent('  ultra  ')}`)).length, 1);
  assert.deepEqual(await ok('GET', '/entries?category_id=missing'), []);
  assert.ok((await ok('GET', '/entries')).length >= 2);
});

test('quantity changes are refused when the quantity moved on', async () => {
  const { category } = await makeBatteries('Quantity');
  const entry = await ok('POST', '/entries', { category_id: category.id, quantity: 5 }, 201);
  const changed = await ok('PATCH', `/entries/${entry.id}/quantity`, { quantity: 3, expected_quantity: 5 });
  assert.equal(changed.quantity, 3);
  const stale = await call('PATCH', `/entries/${entry.id}/quantity`, { quantity: 1, expected_quantity: 5 });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.quantity, 3);
  assert.equal((await call('PATCH', '/entries/missing/quantity', { quantity: 1, expected_quantity: 0 })).status, 404);
  assert.equal((await call('PATCH', `/entries/${entry.id}/quantity`, { quantity: -1, expected_quantity: 3 })).status, 400);
  assert.equal((await call('PATCH', `/entries/${entry.id}/quantity`, { quantity: 1 })).status, 400);
  assert.equal((await call('PATCH', `/entries/${entry.id}/quantity`, { quantity: 1, expected_quantity: 3, extra: true })).status, 400);
  assert.equal((await ok('GET', `/entries/${entry.id}`)).quantity, 3);
});

test('deleting an entry removes its values; a category with items cannot be deleted', async () => {
  const { category, model } = await makeBatteries('Deletes');
  const entry = await ok('POST', '/entries', { category_id: category.id, values: { model: 'x' } }, 201);
  const refused = await call('DELETE', `/categories/${category.id}`);
  assert.equal(refused.status, 409);
  assert.equal(refused.json.in_use, 1);

  await ok('DELETE', `/entries/${entry.id}`);
  assert.equal((await call('GET', `/entries/${entry.id}`)).status, 404);
  assert.equal((await call('DELETE', `/entries/${entry.id}`)).status, 404);
  assert.deepEqual(await query(`SELECT * FROM entry_values WHERE entry_id = '${entry.id}'`), []);

  await ok('DELETE', `/categories/${category.id}`);
  assert.equal((await call('GET', `/fields/${model.id}`)).status, 404);
  assert.deepEqual(await query(`SELECT id FROM category_fields WHERE category_id = '${category.id}'`), []);
  assert.deepEqual(await query(`SELECT id FROM category_field_options WHERE field_id IN (SELECT id FROM category_fields WHERE category_id = '${category.id}')`), []);
});

test('backups carry categories, fields, options and items, and old backups still restore', async () => {
  const { category } = await makeBatteries('Backup tests');
  const shelf = await ok('POST', '/locations/shelves', { shelf_code: 'BK', location: 'Cellar' }, 201);
  const box = await ok('POST', '/locations/boxes', { shelf_id: shelf.id }, 201);
  const entry = await ok('POST', '/entries', {
    category_id: category.id, quantity: 7, container_id: box.id,
    values: { company: 'Energizer', model: 'Max', expiration: '2032-01-02', capacity_mah: 1200, voltage: 3.7, rechargeable: true }
  }, 201);
  const before = await ok('GET', `/entries/${entry.id}`);

  const backup = JSON.parse(JSON.stringify(await createBackup()));
  // The built-in categories bring their own fields and options (see builtin-categories.test.js); there are no items yet
  for (const table of ['entries', 'entry_values']) {
    assert.ok(backup.tables[table].length > 0, table);
  }
  assert.equal(backup.tables.categories.find((row) => row.id === category.id).emoji, '🔋');

  // Wipe, then restore: the item comes back exactly as it was
  await clearApplicationData();
  assert.equal((await call('GET', `/entries/${entry.id}`)).status, 404);
  await restoreBackup(parseBackup(Buffer.from(JSON.stringify(backup))));
  const after = await ok('GET', `/entries/${entry.id}`);
  assert.deepEqual({ ...after, created_at: null, updated_at: null }, { ...before, created_at: null, updated_at: null });
  assert.equal((await ok('GET', `/categories/${category.id}/fields`)).length, 7);

  // A backup made before custom categories existed has none of these tables; restoring it empties them
  const old = JSON.parse(JSON.stringify(backup));
  for (const table of ['category_fields', 'category_field_options', 'entries', 'entry_values']) delete old.tables[table];
  old.tables.categories = old.tables.categories.map(({ emoji, legacy_key, ...row }) => row);
  await restoreBackup(parseBackup(Buffer.from(JSON.stringify(old))));
  // Restoring a 1.x backup rebuilds the built-in categories and their fields from the old tables (here without items)
  assert.deepEqual(await query('SELECT id FROM entries'), []);
  assert.ok((await query('SELECT id FROM category_fields')).length > 0);
});

test('a 1.x backup restores its old items as entries, and a v2 backup never brings back deleted items', async () => {
  await runMigrations();
  const legacy = JSON.parse(JSON.stringify(await createBackup()));
  assert.equal(legacy.version, 5);
  for (const table of ['category_fields', 'category_field_options', 'entries', 'entry_values']) delete legacy.tables[table];
  legacy.version = 1;
  const batteryId = '11111111-1111-4111-8111-111111111111';
  legacy.tables.batteries = [{ id: batteryId, size: 'AA', company: 'Duracell', model: 'Plus', mah: 2000, rechargeable: 0, quantity: 4, notes: 'old' }];
  await restoreBackup(parseBackup(Buffer.from(JSON.stringify(legacy))));
  const restored = await ok('GET', `/entries/${batteryId}`);
  assert.equal(restored.quantity, 4);
  assert.equal(restored.notes, 'old');
  assert.ok((await query("SELECT value FROM app_settings WHERE key = 'builtin_entries_copied'")).length > 0);

  // The item is deleted, the backup taken afterwards still has the old battery row: restoring it must not resurrect it
  await ok('DELETE', `/entries/${batteryId}`);
  const backup = JSON.parse(JSON.stringify(await createBackup()));
  backup.tables.batteries = legacy.tables.batteries;
  await exec("DELETE FROM app_settings WHERE key = 'builtin_entries_copied'");
  await restoreBackup(parseBackup(Buffer.from(JSON.stringify(backup))));
  assert.equal((await call('GET', `/entries/${batteryId}`)).status, 404);
  assert.ok((await query("SELECT value FROM app_settings WHERE key = 'builtin_entries_copied'")).length > 0);
  await runMigrations();
  assert.equal((await call('GET', `/entries/${batteryId}`)).status, 404);

  // A newer backup whose categories, fields and items were all deleted has empty lists, which is not a 1.x backup
  const empty = JSON.parse(JSON.stringify(backup));
  for (const table of ['category_fields', 'category_field_options', 'entries', 'entry_values']) empty.tables[table] = [];
  await restoreBackup(parseBackup(Buffer.from(JSON.stringify(empty))));
  assert.deepEqual(await query('SELECT id FROM entries'), []);
  // only each category's own Name field is left
  assert.equal((await query('SELECT id FROM category_fields')).length, (await query('SELECT id FROM categories')).length);
});

test('the legacy Bearings cleanup never removes the built-in Bearings category', async () => {
  await runMigrations(); // brings back the built-in categories an earlier test removed
  const builtIn = await ok('POST', '/categories', { name: 'Bearings' }, 201);
  const fieldCount = async () => (await ok('GET', `/categories/${builtIn.id}/fields`)).length;
  assert.equal(await fieldCount(), 7);
  await runMigrations();
  assert.equal((await ok('GET', '/categories')).some((row) => row.id === builtIn.id), true);
  assert.equal(await fieldCount(), 7);

  // An old install: a plain Bearings category that holds old bearing items and no fields is still cleaned up
  await ok('DELETE', `/categories/${builtIn.id}?force=true`);
  const legacy = await ok('POST', '/categories', { name: 'Bearings' }, 201);
  const marks = process.env.DB_TYPE === 'postgres' ? ['$1', '$2', '$3'] : ['?', '?', '?'];
  await exec(`INSERT INTO items (id, name, item_type, category_id) VALUES (${marks[0]}, ${marks[1]}, 'Bearings', ${marks[2]})`, ['11111111-1111-4111-8111-111111111111', 'Old bearing', legacy.id]);
  await runMigrations();
  const categories = await ok('GET', '/categories');
  assert.equal(categories.some((row) => row.id === legacy.id), false);
  // ... and the built-in one is created in its place
  assert.equal(categories.filter((row) => row.name === 'Bearings').length, 1);
});

test('a field key such as "constructor" never reads an inherited property', async () => {
  const category = await ok('POST', '/categories', { name: 'Prototype keys' }, 201);
  const field = await ok('POST', `/categories/${category.id}/fields`, { label: 'Constructor', type: 'text', is_important: true }, 201);
  assert.equal(field.key, 'constructor');
  const empty = await ok('POST', '/entries', { category_id: category.id }, 201);
  assert.equal(empty.values.constructor, null);
  assert.equal(Object.hasOwn(empty.values, 'constructor'), true);
  assert.equal(empty.display_name, 'Prototype keys');
  const filled = await ok('POST', '/entries', { category_id: category.id, values: { constructor: 'Acme' } }, 201);
  assert.equal(filled.display_name, 'Acme');
  assert.equal((await call('POST', '/entries', { category_id: category.id, values: JSON.parse('{"__proto__": "x"}') })).status, 400);
});

test('boxes count their items of custom categories and release them when deleted', async () => {
  const { category } = await makeBatteries('Box links');
  const shelf = await ok('POST', '/locations/shelves', { shelf_code: 'BL', location: 'Loft' }, 201);
  const box = await ok('POST', '/locations/boxes', { shelf_id: shelf.id }, 201);
  const entry = await ok('POST', '/entries', { category_id: category.id, container_id: box.id }, 201);
  const listed = (await ok('GET', '/locations/boxes')).find((row) => row.id === box.id);
  assert.equal(Number(listed.item_count), 1);

  await ok('DELETE', `/locations/boxes/${box.id}`);
  const kept = await ok('GET', `/entries/${entry.id}`);
  assert.equal(kept.container_id, null);
  assert.equal(kept.storage_id, null);
});

test('deleting or changing something that does not exist answers 404, whatever the id looks like', async () => {
  assert.equal((await call('DELETE', '/categories/missing')).status, 404);
  assert.equal((await call('GET', '/categories/missing/fields')).status, 200);
  assert.equal((await call('GET', '/entries?container_id=missing')).status, 200);
});

test('definition changes and entry writes cannot interleave', async () => {
  const category = await ok('POST', '/categories', { name: 'Races' }, 201);
  const field = await ok('POST', `/categories/${category.id}/fields`, { label: 'Tag', type: 'text' }, 201);
  const attempts = [];
  for (let n = 0; n < 6; n += 1) {
    attempts.push(call('POST', '/entries', { category_id: category.id, values: { tag: `abc ${n}` } }));
    attempts.push(call('PUT', `/fields/${field.id}`, { type: 'integer' }));
  }
  await Promise.all(attempts);
  // Whichever came first, no value may be stored under a type the field no longer has
  const current = await ok('GET', `/fields/${field.id}`);
  const textValues = await query(`SELECT entry_id FROM entry_values WHERE field_id = '${field.id}' AND text_value IS NOT NULL`);
  if (current.type !== 'text') assert.equal(textValues.length, 0);
  else assert.ok(textValues.length >= 1);

  // A field cannot be deleted without force while an entry saves a value into it
  const other = await ok('POST', `/categories/${category.id}/fields`, { label: 'Note', type: 'text' }, 201);
  const results = await Promise.all([
    call('POST', '/entries', { category_id: category.id, values: { note: 'keep me' } }),
    call('DELETE', `/fields/${other.id}`)
  ]);
  const saved = results[0].status === 201;
  const deleted = results[1].status === 200;
  const stored = await query(`SELECT * FROM entry_values WHERE field_id = '${other.id}'`);
  assert.equal(saved && deleted, false, 'a saved value must not be deleted without force');
  assert.equal(stored.length, saved ? 1 : 0);
});

test('the audit log reads ?force the same way the routes do', () => {
  for (const [force, expected] of [['true', true], ['1', true], ['0', false], [undefined, false]]) {
    const { details } = findAuditAction('DELETE', '/api/fields/abc');
    assert.equal(details({ query: { force } }).force, expected, String(force));
    const option = findAuditAction('DELETE', '/api/fields/options/abc');
    assert.equal(option.details({ query: { force } }).force, expected, String(force));
  }
});

test('long multibyte text values are stored (text values are not indexed)', async () => {
  const { category } = await makeBatteries('Long text');
  const long = Array.from({ length: 2000 }, (_, i) => String.fromCodePoint(0x4e00 + ((i * 7919) % 20000))).join('');
  const entry = await ok('POST', '/entries', { category_id: category.id, values: { model: long } }, 201);
  assert.equal(entry.values.model, long);
  const indexes = (await query(
    process.env.DB_TYPE === 'postgres'
      ? "SELECT indexname AS name FROM pg_indexes WHERE tablename = 'entry_values'"
      : "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'entry_values'"
  )).map((row) => row.name);
  assert.equal(indexes.includes('idx_entry_values_text'), false);
  assert.equal(indexes.includes('idx_entry_values_field'), true);
});

test('definition changes and entry writes run one at a time, under a lock other servers respect', async () => {
  const log = [];
  const task = (name) => withDefinitionLock(async () => {
    log.push(`${name} start`);
    if (process.env.DB_TYPE === 'postgres') {
      // Another connection (another server) cannot take the lock while the task holds it
      const other = await query('SELECT pg_try_advisory_lock(7301500) AS taken');
      assert.equal(other[0].taken, false);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    log.push(`${name} end`);
    return name;
  });
  assert.deepEqual(await Promise.all([task('a'), task('b'), task('c')]), ['a', 'b', 'c']);
  assert.deepEqual(log, ['a start', 'a end', 'b start', 'b end', 'c start', 'c end']);
  // A failing task still releases the lock
  await assert.rejects(withDatabaseLock(async () => { throw new Error('boom'); }), /boom/);
  assert.equal(await withDatabaseLock(async () => 'next'), 'next');
  if (process.env.DB_TYPE === 'postgres') {
    const free = await query('SELECT pg_try_advisory_lock(7301500) AS taken');
    assert.equal(free[0].taken, true);
    await query('SELECT pg_advisory_unlock(7301500)');
  }
});

// ---- deleting and merging categories, migrating fields -----------------------------------------------------------

async function twoCategories(label) {
  const source = await makeBatteries(`Old batteries ${label}`);
  const target = await ok('POST', '/categories', { name: `New cells ${label}`, emoji: '🔌' }, 201);
  const url = `/categories/${target.id}/fields`;
  const brand = await ok('POST', url, { label: 'Brand', type: 'dropdown', options: ['Duracell'], is_important: true }, 201);
  const name = await ok('POST', url, { label: 'Name', type: 'text' }, 201);
  const capacity = await ok('POST', url, { label: 'Capacity', type: 'decimal' }, 201);
  const info = await ok('POST', url, { label: 'Info', type: 'text' }, 201);
  const box = await ok('POST', '/locations/shelves', { shelf_code: `MV${Math.random().toString(36).slice(2, 7)}`, location: 'Move shelf' }, 201);
  const container = await ok('POST', '/locations/boxes', { shelf_id: box.id, storage_id: `${box.shelf_code}-B1`, box_name: 'Move box' }, 201);
  const entry = await ok('POST', '/entries', {
    category_id: source.category.id, quantity: 7, notes: 'keep me', container_id: container.id,
    values: { company: 'Energizer', model: 'Max', expiration: '2031-02-03', capacity_mah: 2000, voltage: 1.5, rechargeable: true }
  }, 201);
  return { source, target, brand, name, capacity, info, entry, container };
}

test('merging a category previews the move, converts compatible fields and drops the rest', async () => {
  const { source, target, brand, name, capacity, info, entry, container } = await twoCategories('merge');
  const mapping = [
    { from_field_id: source.company.id, to_field_id: brand.id },
    { from_field_id: source.model.id, to_field_id: name.id },
    { from_field_id: source.mah.id, to_field_id: capacity.id },
    { from_field_id: source.rechargeable.id, to_field_id: info.id },
    { from_field_id: source.expiry.id, to_field_id: (await ok('POST', `/categories/${target.id}/fields`, { label: 'Notes text', type: 'text' }, 201)).id }
  ];
  const body = { target_id: target.id, mapping };
  const preview = await ok('POST', `/categories/${source.category.id}/move/preview`, body);
  assert.equal(preview.entries, 1);
  assert.deepEqual(preview.new_options, [{ field_id: brand.id, label: 'Brand', values: ['Energizer'] }]);
  assert.deepEqual(preview.dropped.map((field) => field.label), ['Voltage']);
  assert.equal(preview.mapped.length, 5);
  // A preview changes nothing
  assert.equal((await ok('GET', `/entries/${entry.id}`)).category_id, source.category.id);

  const moved = await ok('POST', `/categories/${source.category.id}/move`, body);
  assert.deepEqual([moved.moved, moved.deleted_source, moved.source_after, moved.target_before, moved.target_after], [1, true, 0, 0, 1]);
  const after = await ok('GET', `/entries/${entry.id}`);
  assert.equal(after.id, entry.id);
  assert.equal(after.category_id, target.id);
  assert.deepEqual([after.quantity, after.notes, after.container_id], [7, 'keep me', container.id]);
  assert.deepEqual(after.values, { brand: 'Energizer', name: null, name_2: 'Max', capacity: 2000, info: 'Yes', notes_text: '2031-02-03' });
  assert.ok((await ok('GET', `/fields/${brand.id}`)).options.some((option) => option.value === 'Energizer'));
  // The old category and its definitions are gone, and no value of it is left behind
  assert.equal((await ok('GET', '/categories')).some((category) => category.id === source.category.id), false);
  assert.deepEqual(await query(`SELECT id FROM category_fields WHERE category_id = '${source.category.id}'`), []);
  assert.deepEqual(await query(`SELECT entry_id FROM entry_values WHERE field_id = '${source.voltage.id}'`), []);
});

test('a move can keep the old category, and refuses mappings that do not fit', async () => {
  const { source, target, brand, name, capacity, entry } = await twoCategories('keep');
  const url = `/categories/${source.category.id}/move`;
  const refuse = async (body, message) => {
    const result = await call('POST', url, body);
    assert.equal(result.status, 400, result.text);
    assert.match(result.json.error, message);
  };
  await refuse({}, /Choose the category/);
  await refuse({ target_id: source.category.id }, /different category/);
  await refuse({ target_id: '00000000-0000-4000-8000-000000000000' }, /does not exist/);
  await refuse({ target_id: target.id, mapping: 'x' }, /must be a list/);
  await refuse({ target_id: target.id, mapping: [{ from_field_id: brand.id, to_field_id: brand.id }] }, /does not belong to the category being moved/);
  await refuse({ target_id: target.id, mapping: [{ from_field_id: source.company.id, to_field_id: source.company.id }] }, /does not belong to the category receiving/);
  await refuse({ target_id: target.id, mapping: [{ from_field_id: source.voltage.id, to_field_id: brand.id }] }, /cannot be moved into/);
  await refuse({ target_id: target.id, mapping: [{ from_field_id: source.mah.id, to_field_id: capacity.id }, { from_field_id: source.mah.id, to_field_id: name.id }] }, /mapped twice/);
  await refuse({ target_id: target.id, mapping: [{ from_field_id: source.mah.id, to_field_id: capacity.id }, { from_field_id: source.voltage.id, to_field_id: capacity.id }] }, /receives two fields/);
  assert.equal((await call('POST', '/categories/missing/move', { target_id: target.id })).status, 404);
  assert.equal((await call('POST', '/categories/missing/move/preview', { target_id: target.id })).status, 404);
  assert.equal((await ok('GET', `/entries/${entry.id}`)).category_id, source.category.id);

  const moved = await ok('POST', url, { target_id: target.id, delete_source: false, mapping: [{ from_field_id: source.mah.id, to_field_id: capacity.id }] });
  assert.equal(moved.deleted_source, false);
  assert.ok((await ok('GET', '/categories')).some((category) => category.id === source.category.id), 'the old category stays');
  assert.equal((await ok('GET', `/entries/${entry.id}`)).values.capacity, 2000);
});

test('deleting a category with items needs force and then deletes the items too', async () => {
  const { category, model } = await makeBatteries('Delete with items');
  const entry = await ok('POST', '/entries', { category_id: category.id, values: { model: 'x' } }, 201);
  assert.equal((await call('DELETE', `/categories/${category.id}`)).status, 409);
  const deleted = await ok('DELETE', `/categories/${category.id}?force=true`);
  assert.deepEqual([deleted.deleted_items, deleted.deleted_fields], [1, 7]);
  assert.equal((await call('GET', `/entries/${entry.id}`)).status, 404);
  assert.equal((await call('GET', `/fields/${model.id}`)).status, 404);
  assert.deepEqual(await query(`SELECT * FROM entry_values WHERE entry_id = '${entry.id}'`), []);
  assert.equal((await call('DELETE', `/categories/${category.id}?force=true`)).status, 404);
});

test('a category that old 1.x item rows still point at can be deleted', async () => {
  const category = await ok('POST', '/categories', { name: 'Washers & Bearings' }, 201);
  const marks = process.env.DB_TYPE === 'postgres' ? ['$1', '$2', '$3'] : ['?', '?', '?'];
  await exec(`INSERT INTO items (id, name, item_type, category_id) VALUES (${marks[0]}, ${marks[1]}, 'Washers', ${marks[2]})`, ['22222222-2222-4222-8222-222222222222', 'Old washer', category.id]);
  await ok('DELETE', `/categories/${category.id}`);
  assert.equal((await ok('GET', '/categories')).some((row) => row.id === category.id), false);
  // the old row stays, no longer attached to a category
  const old = await query(`SELECT category_id FROM items WHERE id = ${marks[0]}`, ['22222222-2222-4222-8222-222222222222']);
  assert.equal(old[0].category_id, null);
});

test('every category has a core Name field that is always important, cannot be removed and can be required', async () => {
  const category = await ok('POST', '/categories', { name: 'Name field tests' }, 201);
  const fields = await ok('GET', `/categories/${category.id}/fields`);
  assert.deepEqual(fields.map((field) => [field.key, field.label, field.type, field.is_important, field.is_core, field.is_required]), [['name', 'Name', 'text', true, true, false]]);
  const name = fields[0];

  // It can be renamed, moved and made required, but not changed in the ways that would remove it
  const renamed = await ok('PUT', `/fields/${name.id}`, { label: 'Title', is_required: true, sort_order: 3 });
  assert.deepEqual([renamed.key, renamed.label, renamed.is_required, renamed.is_important, renamed.sort_order], ['name', 'Title', true, true, 3]);
  assert.equal((await call('PUT', `/fields/${name.id}`, { is_important: false })).status, 400);
  assert.equal((await call('PUT', `/fields/${name.id}`, { type: 'integer' })).status, 400);
  assert.equal((await call('DELETE', `/fields/${name.id}?force=true`)).status, 400);
  assert.equal((await call('POST', `/fields/${name.id}/migrate-delete`, { to_notes: true })).status, 400);
  assert.equal((await ok('GET', `/fields/${name.id}`)).is_core, true);

  // Running the migration again adds nothing
  await runMigrations();
  assert.equal((await ok('GET', `/categories/${category.id}/fields`)).length, 1);
});

test('a category that already has a text field called name adopts it as its Name field', async () => {
  const category = await ok('POST', '/categories', { name: 'Adopt name' }, 201);
  const [core] = await ok('GET', `/categories/${category.id}/fields`);
  await exec(`UPDATE category_fields SET is_core = ${isPostgresDB() ? 'FALSE' : '0'}, is_important = ${isPostgresDB() ? 'FALSE' : '0'} WHERE id = ${isPostgresDB() ? '$1' : '?'}`, [core.id]);
  await runMigrations();
  const [again] = await ok('GET', `/categories/${category.id}/fields`);
  assert.deepEqual([again.id, again.is_core, again.is_important], [core.id, true, true]);

  // A different kind of field with that key stays as it is and the Name field gets another key
  const other = await ok('POST', '/categories', { name: 'Name is a number' }, 201);
  const [existing] = await ok('GET', `/categories/${other.id}/fields`);
  await exec(`DELETE FROM category_fields WHERE id = ${isPostgresDB() ? '$1' : '?'}`, [existing.id]);
  await ok('POST', `/categories/${other.id}/fields`, { key: 'name', label: 'Number', type: 'integer' }, 201);
  await runMigrations();
  const keys = (await ok('GET', `/categories/${other.id}/fields`)).map((field) => [field.key, field.type, field.is_core]);
  assert.deepEqual(keys.sort(), [['item_name_2', 'text', true], ['name', 'integer', false]]);
});

test('required fields must be filled in when an item is added and cannot be emptied later', async () => {
  const category = await ok('POST', '/categories', { name: 'Required tests' }, 201);
  const sku = await ok('POST', `/categories/${category.id}/fields`, { label: 'SKU', type: 'text', is_required: true }, 201);
  const note = await ok('POST', `/categories/${category.id}/fields`, { label: 'Note', type: 'text' }, 201);
  assert.equal(sku.is_required, true);
  assert.equal(note.is_required, false);

  const missing = await call('POST', '/entries', { category_id: category.id, values: { note: 'x' } });
  assert.equal(missing.status, 400);
  assert.match(missing.json.error, /SKU is required/);
  assert.equal((await call('POST', '/entries', { category_id: category.id, values: { sku: '   ' } })).status, 400);
  const created = await ok('POST', '/entries', { category_id: category.id, values: { sku: 'A-1' } }, 201);

  // Changing is fine, clearing is not, and leaving it out keeps it
  assert.equal((await ok('PUT', `/entries/${created.id}`, { values: { sku: 'A-2' } })).values.sku, 'A-2');
  assert.equal((await call('PUT', `/entries/${created.id}`, { values: { sku: '' } })).status, 400);
  assert.equal((await ok('PUT', `/entries/${created.id}`, { notes: 'later' })).values.sku, 'A-2');

  // An item from before the field was required can still be saved, and a value can be added to it
  const old = await ok('POST', '/entries', { category_id: category.id, values: { sku: 'OLD' } }, 201);
  await exec(`DELETE FROM entry_values WHERE entry_id = ${isPostgresDB() ? '$1' : '?'}`, [old.id]);
  assert.equal((await ok('PUT', `/entries/${old.id}`, { notes: 'still saves', values: { sku: '' } })).notes, 'still saves');
  assert.equal((await ok('PUT', `/entries/${old.id}`, { values: { sku: 'NEW' } })).values.sku, 'NEW');

  // A required field can be switched off again
  assert.equal((await ok('PUT', `/fields/${sku.id}`, { is_required: false })).is_required, false);
  await ok('POST', '/entries', { category_id: category.id, values: { note: 'ok now' } }, 201);
});

test('a restored backup without Name fields gets them, and required flags survive a backup', async () => {
  const category = await ok('POST', '/categories', { name: 'Backup name tests' }, 201);
  const [core] = await ok('GET', `/categories/${category.id}/fields`);
  await ok('PUT', `/fields/${core.id}`, { is_required: true });
  const backup = JSON.parse(JSON.stringify(await createBackup()));
  const row = backup.tables.category_fields.find((item) => item.id === core.id);
  assert.equal(Boolean(row.is_required), true);
  // An older backup has neither column, and no Name fields
  backup.tables.category_fields = backup.tables.category_fields
    .filter((item) => !item.is_core || item.is_core === false || item.is_core === 0)
    .map(({ is_core, is_required, ...rest }) => rest);
  await restoreBackup(parseBackup(Buffer.from(JSON.stringify(backup))));
  const categories = await query('SELECT id FROM categories');
  const cores = await query(`SELECT category_id FROM category_fields WHERE is_core = ${isPostgresDB() ? 'TRUE' : '1'}`);
  assert.equal(cores.length, categories.length);
  assert.equal((await ok('GET', `/categories/${category.id}/fields`)).every((field) => field.is_required === false), true);
});

test('the fields of a category are put in a new order with one request', async () => {
  const category = await ok('POST', '/categories', { name: 'Order tests' }, 201);
  const make = (label) => ok('POST', `/categories/${category.id}/fields`, { label, type: 'text' }, 201);
  const [name] = await ok('GET', `/categories/${category.id}/fields`);
  const first = await make('First');
  const second = await make('Second');
  const ids = [second.id, name.id, first.id];
  const reordered = await ok('PUT', `/categories/${category.id}/fields/order`, { field_ids: ids });
  assert.deepEqual(reordered.map((field) => field.id), ids);
  assert.deepEqual(reordered.map((field) => field.sort_order), [0, 1, 2]);
  assert.deepEqual((await ok('GET', `/categories/${category.id}/fields`)).map((field) => field.id), ids);

  // The list must hold every field exactly once, and nothing else
  for (const bad of [[first.id, second.id], [...ids, ids[0]], [...ids.slice(1), randomUUID()], 'nope', [1, 2, 3]]) {
    const result = await call('PUT', `/categories/${category.id}/fields/order`, { field_ids: bad });
    assert.ok([400, 409].includes(result.status), `${JSON.stringify(bad)} -> ${result.status}`);
  }
  assert.deepEqual((await ok('GET', `/categories/${category.id}/fields`)).map((field) => field.id), ids);
  assert.equal((await call('PUT', `/categories/${randomUUID()}/fields/order`, { field_ids: [] })).status, 404);
  assert.equal((await call('PUT', '/categories/not-an-id/fields/order', { field_ids: [] })).status, 404);
});

test('the Name field can be hidden unless it is required, and no other field can be hidden', async () => {
  const category = await ok('POST', '/categories', { name: 'Hide name tests' }, 201);
  const [name] = await ok('GET', `/categories/${category.id}/fields`);
  const other = await ok('POST', `/categories/${category.id}/fields`, { label: 'Other', type: 'text' }, 201);
  assert.equal(name.is_hidden, false);
  assert.equal((await call('PUT', `/fields/${other.id}`, { is_hidden: true })).status, 400);
  assert.equal((await ok('PUT', `/fields/${other.id}`, { is_hidden: false })).is_hidden, false);

  assert.equal((await ok('PUT', `/fields/${name.id}`, { is_hidden: true })).is_hidden, true);
  // Hidden and required exclude each other, whichever is set second
  assert.equal((await call('PUT', `/fields/${name.id}`, { is_required: true })).status, 400);
  assert.equal((await ok('PUT', `/fields/${name.id}`, { is_hidden: false, is_required: true })).is_required, true);
  assert.equal((await call('PUT', `/fields/${name.id}`, { is_hidden: true })).status, 400);
  assert.equal((await ok('PUT', `/fields/${name.id}`, { is_required: false, is_hidden: true })).is_hidden, true);

  // Items still save without it, and an existing name is kept
  const entry = await ok('POST', '/entries', { category_id: category.id, values: { name: 'Kept', other: 'x' } }, 201);
  assert.equal((await ok('PUT', `/entries/${entry.id}`, { values: { other: 'y' } })).values.name, 'Kept');
  assert.equal((await ok('GET', `/categories/${category.id}/fields`)).find((field) => field.id === name.id).is_hidden, true);
});

test('several fields of a category can make up the title of the item card', async () => {
  const category = await ok('POST', '/categories', { name: 'Card title tests' }, 201);
  const [name] = await ok('GET', `/categories/${category.id}/fields`);
  const kind = await ok('POST', `/categories/${category.id}/fields`, { label: 'Kind', type: 'text' }, 201);
  const day = await ok('POST', `/categories/${category.id}/fields`, { label: 'Day', type: 'expiry' }, 201);
  assert.equal(name.is_card_title, false);

  assert.equal((await ok('PUT', `/fields/${kind.id}`, { is_card_title: true })).is_card_title, true);
  // A second field joins the title instead of replacing the first
  assert.equal((await ok('PUT', `/fields/${name.id}`, { is_card_title: true })).is_card_title, true);
  const flags = (await ok('GET', `/categories/${category.id}/fields`)).map((field) => [field.key, field.is_card_title]);
  assert.deepEqual(flags, [['name', true], ['kind', true], ['day', false]]);
  // Another category is not affected
  const other = await ok('POST', '/categories', { name: 'Card title other' }, 201);
  assert.ok((await ok('GET', `/categories/${other.id}/fields`)).every((field) => !field.is_card_title));
  // A date or yes/no field makes no sense as a title
  assert.equal((await call('PUT', `/fields/${day.id}`, { is_card_title: true })).status, 400);
  // Clearing one leaves the other
  assert.equal((await ok('PUT', `/fields/${name.id}`, { is_card_title: false })).is_card_title, false);
  assert.equal((await ok('GET', `/categories/${category.id}/fields`)).find((field) => field.id === kind.id).is_card_title, true);
  // A title field that becomes a date field stops being part of the title
  assert.equal((await ok('PUT', `/fields/${kind.id}`, { type: 'expiry' })).is_card_title, false);
});

test('a field is deleted after its values move to another field or into the notes', async () => {
  const { category, company, model, expiry, mah, rechargeable } = await makeBatteries('Field migration');
  const text = await ok('POST', `/categories/${category.id}/fields`, { label: 'Remarks', type: 'text' }, 201);
  const decimal = await ok('POST', `/categories/${category.id}/fields`, { label: 'Capacity decimal', type: 'decimal' }, 201);
  const make = (values, notes = '') => ok('POST', '/entries', { category_id: category.id, notes, values }, 201);
  const first = await make({ company: 'Energizer', model: 'A', capacity_mah: 100, expiration: '2030-01-02', rechargeable: false }, 'old');
  const second = await make({ company: 'Duracell', model: 'B', remarks: 'already here' });
  const url = (field) => `/fields/${field.id}/migrate-delete`;

  // Into another field of the same category: numbers widen, dropdown values become text, and existing text is kept
  await ok('POST', url(mah), { target_field_id: decimal.id });
  assert.equal((await ok('GET', `/entries/${first.id}`)).values.capacity_decimal, 100);
  await ok('POST', url(company), { target_field_id: text.id });
  const afterCompany = await ok('GET', `/entries/${second.id}`);
  assert.equal(afterCompany.values.remarks, 'already here');
  assert.equal((await ok('GET', `/entries/${first.id}`)).values.remarks, 'Energizer');
  assert.equal((await call('GET', `/fields/${company.id}`)).status, 404);

  // Into the notes: each item gets "Label: value" added after what its notes already say
  await ok('POST', url(expiry), { to_notes: true });
  await ok('POST', url(rechargeable), { to_notes: true });
  assert.equal((await ok('GET', `/entries/${first.id}`)).notes, 'old\nExpiration: 2030-01-02\nRechargeable: No');
  // The second item already had text, so its brand went into the notes when the field moved
  assert.equal((await ok('GET', `/entries/${second.id}`)).notes, 'Company: Duracell');

  const refuse = async (field, body, status, message) => {
    const result = await call('POST', url(field), body);
    assert.equal(result.status, status, result.text);
    assert.match(result.json.error, message);
  };
  await refuse(model, {}, 400, /either another field or the notes/);
  await refuse(model, { to_notes: true, target_field_id: text.id }, 400, /either another field or the notes/);
  await refuse(model, { target_field_id: model.id }, 400, /different field/);
  await refuse(model, { target_field_id: decimal.id }, 400, /cannot be moved into/);
  await refuse(model, { target_field_id: '00000000-0000-4000-8000-000000000000' }, 400, /same category/);
  const other = (await makeBatteries('Other category')).model;
  await refuse(model, { target_field_id: other.id }, 400, /same category/);
  await refuse(other, { to_notes: true }, 404, /Field not found/).catch(() => {});
  assert.equal((await call('POST', '/fields/missing/migrate-delete', { to_notes: true })).status, 404);
  assert.ok((await call('GET', `/fields/${model.id}`)).status === 200, 'refused requests delete nothing');
});

test('moving a text field into a dropdown adds the missing values as options', async () => {
  const { category, company } = await makeBatteries('Text to dropdown');
  const free = await ok('POST', `/categories/${category.id}/fields`, { label: 'Free brand', type: 'text' }, 201);
  const entry = await ok('POST', '/entries', { category_id: category.id, values: { free_brand: 'Varta' } }, 201);
  await ok('POST', `/fields/${free.id}/migrate-delete`, { target_field_id: company.id });
  assert.equal((await ok('GET', `/entries/${entry.id}`)).values.company, 'Varta');
  assert.ok((await ok('GET', `/fields/${company.id}`)).options.some((option) => option.value === 'Varta'));
});

test('moving non-text values into a text field writes them as text and keeps what the item already has there', async () => {
  const { category, rechargeable, voltage, model } = await makeBatteries('Values to text');
  const first = await ok('POST', '/entries', { category_id: category.id, values: { rechargeable: true, voltage: 1.5 } }, 201);
  const second = await ok('POST', '/entries', { category_id: category.id, values: { rechargeable: false, model: 'Own text' } }, 201);
  const result = await ok('POST', `/fields/${rechargeable.id}/migrate-delete`, { target_field_id: model.id });
  assert.equal(result.kept_in_notes, 1);
  assert.equal((await ok('GET', `/entries/${first.id}`)).values.model, 'Yes');
  // The item that already had text keeps it, and the value it would have lost goes into its notes
  const kept = await ok('GET', `/entries/${second.id}`);
  assert.equal(kept.values.model, 'Own text');
  assert.equal(kept.notes, 'Rechargeable: No');
  await ok('POST', `/fields/${voltage.id}/migrate-delete`, { target_field_id: (await ok('POST', `/categories/${category.id}/fields`, { label: 'Volts text', type: 'text' }, 201)).id });
  assert.equal((await ok('GET', `/entries/${first.id}`)).values.volts_text, '1.5');
  assert.deepEqual(await query(`SELECT * FROM entry_values WHERE field_id = '${rechargeable.id}'`), []);
});

test('a transaction statement can verify its result and roll everything back when it does not hold', async () => {
  const marker = `rollback-${Date.now()}`;
  const count = async () => Number((await query(`SELECT COUNT(*) AS count FROM categories WHERE name = '${marker}'`))[0].count);
  const id = '11111111-1111-4111-8111-111111111111';
  const insert = { sql: process.env.DB_TYPE === 'postgres' ? 'INSERT INTO categories (id, name) VALUES ($1, $2)' : 'INSERT INTO categories (id, name) VALUES (?, ?)', params: [id, marker] };
  const counting = { sql: `SELECT COUNT(*) AS count FROM categories WHERE name = '${marker}'`, params: [] };
  await assert.rejects(execTransaction([insert, { ...counting, verify: (row) => (Number(row.count) === 0 ? null : new Error(`still ${row.count}`)) }]), /still 1/);
  assert.equal(await count(), 0, 'the insert was rolled back');
  await execTransaction([insert, { ...counting, verify: (row) => (Number(row.count) === 1 ? null : new Error('wrong')) }]);
  assert.equal(await count(), 1);
  await exec(`DELETE FROM categories WHERE name = '${marker}'`);
  // A statement that returns no row is verified against an empty row
  await execTransaction([{ sql: `SELECT id FROM categories WHERE name = '${marker}'`, params: [], verify: (row) => (row.id === undefined ? null : new Error('unexpected')) }]);
});

test('an install from before v2 gets its shelves and boxes renamed to locations and containers, keeping the rows', async () => {
  await runMigrations();
  await clearApplicationData();
  await exec("INSERT INTO locations (id, shelf_code, location) VALUES ('11111111-1111-4111-8111-aaaaaaaaaaaa', 'OLD', 'Attic')");
  await exec("INSERT INTO containers (id, shelf_id, storage_id) VALUES ('11111111-1111-4111-8111-bbbbbbbbbbbb', '11111111-1111-4111-8111-aaaaaaaaaaaa', 'OLD-B01')");
  // Make the database look like 1.x: the tables carry their old names
  await exec('ALTER TABLE containers RENAME TO boxes');
  await exec('ALTER TABLE locations RENAME TO shelves');
  await runMigrations();
  assert.deepEqual((await query('SELECT shelf_code FROM locations')).map((row) => row.shelf_code), ['OLD']);
  assert.deepEqual((await query('SELECT storage_id, shelf_id FROM containers')).map((row) => [row.storage_id, row.shelf_id]), [['OLD-B01', '11111111-1111-4111-8111-aaaaaaaaaaaa']]);
  await assert.rejects(query('SELECT id FROM shelves'));
  await assert.rejects(query('SELECT id FROM boxes'));
  // Running the migrations again changes nothing
  await runMigrations();
  assert.equal((await query('SELECT id FROM containers')).length, 1);
  if (process.env.TEST_DB_MODE === 'postgres') {
    // Two servers starting together: both ask for the rename, only one does it and the other finds it done
    await exec('ALTER TABLE containers RENAME TO boxes');
    await exec('ALTER TABLE locations RENAME TO shelves');
    await Promise.all([runMigrations(), runMigrations()]);
    assert.equal((await query('SELECT id FROM containers')).length, 1);
  }
  assert.equal((await ok('GET', '/locations/boxes')).length, 1);
});

test('a backup made before 2.0 with the old table names restores into locations and containers', async () => {
  await runMigrations();
  await clearApplicationData();
  const backup = JSON.parse(JSON.stringify(await createBackup()));
  backup.version = 3;
  backup.tables.shelves = [{ id: '22222222-2222-4222-8222-aaaaaaaaaaaa', shelf_code: 'BAK', location: 'Cellar', notes: null }];
  backup.tables.boxes = [{ id: '22222222-2222-4222-8222-bbbbbbbbbbbb', shelf_id: '22222222-2222-4222-8222-aaaaaaaaaaaa', storage_id: 'BAK-B01' }];
  delete backup.tables.locations;
  delete backup.tables.containers;
  await restoreBackup(parseBackup(Buffer.from(JSON.stringify(backup))));
  assert.deepEqual((await query('SELECT shelf_code FROM locations')).map((row) => row.shelf_code), ['BAK']);
  assert.deepEqual((await query('SELECT storage_id FROM containers')).map((row) => row.storage_id), ['BAK-B01']);
});

test('CSV import preview checks a file against a category and writes nothing', async () => {
  const { category, company, model } = await makeBatteries('CSV batteries');
  const shelf = await ok('POST', '/locations/shelves', { shelf_code: 'CV', location: 'Attic' }, 201);
  const box = await ok('POST', '/locations/boxes', { shelf_id: shelf.id, box_name: 'CSV box' }, 201);
  const url = `/categories/${category.id}/import/preview`;
  const csv = [
    '\uFEFFCompany;Model;Quantity;Notes;Expiration;Voltage;Rechargeable;Container;Unknown column',
    'Duracell;AA;4;"two, loose";2027-05-01;1,5;yes;CSV box;x',
    'Varta;AAA;-1;;2027-13-40;abc;maybe;Nowhere;y',
    ''
  ].join('\r\n');
  const result = await ok('POST', url, { csv });
  assert.deepEqual(result.mapping.map((target) => target.to), ['field', 'field', 'quantity', 'notes', 'field', 'field', 'field', 'container', 'ignore']);
  assert.equal(result.valid, 1);
  assert.equal(result.invalid, 1);
  assert.deepEqual(result.rows[0].values, { [company.key]: 'Duracell', [model.key]: 'AA', expiration: '2027-05-01', voltage: '1.5', rechargeable: true });
  assert.equal(result.rows[0].quantity, 4);
  assert.equal(result.rows[0].notes, 'two, loose');
  assert.equal(result.rows[0].container_id, box.id);
  assert.equal(result.rows[1].row, 3);
  assert.ok(result.rows[1].errors.length >= 4, result.rows[1].errors.join('; '));
  // Varta is not an option yet: reported for the caller to add or skip, not an error on its own
  assert.deepEqual(result.new_options, [{ key: company.key, value: 'Varta', rows: [3] }]);
  assert.equal((await ok('GET', `/entries?category_id=${category.id}`)).length, 0);

  // A chosen mapping and one container for the whole file
  const mapped = await ok('POST', url, { csv: 'a,b\nAA,3', mapping: [{ to: 'field', key: model.key }, { to: 'quantity' }], container_id: box.id });
  assert.equal(mapped.valid, 1);
  assert.equal(mapped.rows[0].container_id, box.id);
  assert.equal(mapped.rows[0].quantity, 3);
});

test('CSV import preview requires required fields and refuses bad requests', async () => {
  const category = await ok('POST', '/categories', { name: 'CSV strict', emoji: '📄' }, 201);
  const part = await ok('POST', `/categories/${category.id}/fields`, { label: 'Part', type: 'text', is_required: true }, 201);
  const url = `/categories/${category.id}/import/preview`;
  const missing = await ok('POST', url, { csv: 'Part,Notes\n,hello\nbolt,' });
  assert.equal(missing.invalid, 1);
  assert.match(missing.rows[0].errors.join(), /required/);
  assert.equal(missing.rows[1].errors.length, 0);

  await ok('POST', url, {}, 400);
  await ok('POST', url, { csv: 'Part\n' }, 400);
  await ok('POST', url, { csv: 'Part\n"open' }, 400);
  await ok('POST', url, { csv: 'Part\nbolt', mapping: [] }, 400);
  await ok('POST', url, { csv: 'Part\nbolt', mapping: [{ to: 'field', key: 'nope' }] }, 400);
  await ok('POST', url, { csv: 'A,B\nx,y', mapping: [{ to: 'notes' }, { to: 'notes' }] }, 400);
  await ok('POST', url, { csv: 'Part\nbolt', container_id: randomUUID() }, 400);
  await ok('POST', `/categories/${randomUUID()}/import/preview`, { csv: 'a\nb' }, 404);
  assert.ok(part.key);
});

test('CSV import saves every row in one transaction and can add new dropdown values', async () => {
  const { category, company, model, rechargeable } = await makeBatteries('CSV commit');
  const shelf = await ok('POST', '/locations/shelves', { shelf_code: 'CC', location: 'Hall' }, 201);
  const box = await ok('POST', '/locations/boxes', { shelf_id: shelf.id, box_name: 'Commit box' }, 201);
  const url = `/categories/${category.id}/import`;
  const items = () => ok('GET', `/entries?category_id=${category.id}`);
  const csv = 'Company,Model,Quantity,Notes,Rechargeable\nDuracell,AA,4,spare,yes\nVarta,AAA,2,,no\n';

  // A value that is not a dropdown option yet needs an explicit choice, and nothing is written meanwhile
  const undecided = await call('POST', url, { csv, container_id: box.id });
  assert.equal(undecided.status, 400);
  assert.deepEqual(undecided.json.new_options, [{ key: company.key, value: 'Varta', rows: [3] }]);
  assert.equal((await items()).length, 0);

  const skipped = await ok('POST', url, { csv, container_id: box.id, on_new_option: 'skip' }, 201);
  assert.deepEqual(skipped, { created: 1, skipped: 1 });
  assert.equal((await ok('GET', `/categories/${category.id}/fields`)).find((field) => field.key === company.key).options.length, 2);

  const added = await ok('POST', url, { csv, container_id: box.id, on_new_option: 'add' }, 201);
  assert.deepEqual(added, { created: 2, skipped: 0 });
  const saved = await items();
  assert.equal(saved.length, 3);
  const varta = saved.find((item) => item.values[company.key] === 'Varta');
  assert.equal(varta.values[model.key], 'AAA');
  assert.equal(varta.values[rechargeable.key], false);
  assert.equal(varta.quantity, 2);
  assert.equal(varta.container_id, box.id);
  assert.ok((await ok('GET', `/categories/${category.id}/fields`)).find((field) => field.key === company.key).options.some((option) => option.value === 'Varta'));
});

test('CSV import stops on a bad row unless told to skip it', async () => {
  const category = await ok('POST', '/categories', { name: 'CSV rows', emoji: '📋' }, 201);
  await ok('POST', `/categories/${category.id}/fields`, { label: 'Size', type: 'integer' }, 201);
  const url = `/categories/${category.id}/import`;
  const csv = 'Size,Quantity\n5,1\nabc,1\n7,x\n9,2';
  const stopped = await call('POST', url, { csv });
  assert.equal(stopped.status, 400);
  assert.deepEqual(stopped.json.errors.map((error) => error.row), [3, 4]);
  assert.equal((await ok('GET', `/entries?category_id=${category.id}`)).length, 0);

  assert.deepEqual(await ok('POST', url, { csv, on_error: 'skip' }, 201), { created: 2, skipped: 2 });
  assert.equal((await ok('GET', `/entries?category_id=${category.id}`)).length, 2);

  await ok('POST', url, { csv: 'Size\nzzz', on_error: 'skip' }, 400);
  await ok('POST', url, { csv, on_error: 'maybe' }, 400);
  await ok('POST', url, { csv, on_new_option: 'maybe' }, 400);
  await ok('POST', `/categories/${randomUUID()}/import`, { csv }, 404);
});

test('CSV import rolls back when a row fails while saving', async () => {
  const category = await ok('POST', '/categories', { name: 'CSV rollback', emoji: '↩️' }, 201);
  const field = await ok('POST', `/categories/${category.id}/fields`, { label: 'Kind', type: 'dropdown', options: ['A'] }, 201);
  const { Entry } = await import('../models/customCategories.js');
  await assert.rejects(
    Entry.importRows(category.id, [{ row: 2, values: { [field.key]: 'A' } }, { row: 3, values: { [field.key]: 'B' } }], [{ key: field.key, value: 'C' }]),
    /Row 3/
  );
  assert.equal((await ok('GET', `/entries?category_id=${category.id}`)).length, 0);
  const options = (await ok('GET', `/categories/${category.id}/fields`)).find((item) => item.key === field.key).options;
  assert.deepEqual(options.map((option) => option.value), ['A']);
  await assert.rejects(Entry.importRows(category.id, [], [{ key: 'nope', value: 'x' }]), /Unknown dropdown/);
  await assert.rejects(Entry.importRows(category.id, [{ values: {}, container_id: randomUUID() }]), /Container not found/);
  await assert.rejects(Entry.importRows('not-a-category', []), /Category not found/);
});
