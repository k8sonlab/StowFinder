import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import express from 'express';

// Runs on SQLite by default. entries-postgres.test.js runs this same file against a throwaway PostgreSQL database.
const directory = await mkdtemp(path.join(os.tmpdir(), 'inventory-types-'));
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
const { runMigrations } = await import('../migrations/run.js');
const { ensureContainerTypes } = await import('../migrations/containerTypes.js');
const { errorHandler } = await import('../utils/httpErrors.js');
const { createBackup, restoreBackup, parseBackup } = await import('../utils/backup.js');
const { mergeBackup } = await import('../utils/mergeBackup.js');
const routes = {
  'container-types': (await import('../routes/containerTypes.js')).default,
  locations: (await import('../routes/locations.js')).default
};

let server;
let base;

before(async () => {
  await initializeDatabase();
  await runMigrations();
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
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const types = async () => (await call('GET', '/container-types')).body;
const typeId = async (code) => (await types()).find((type) => type.code === code).id;

test('a fresh database has the Boxes type and every container is a box', async () => {
  const list = await types();
  assert.deepEqual(list.map((type) => [type.code, type.name]), [['B', 'Boxes']]);
  const shelf = (await call('POST', '/locations/shelves', { shelf_code: 'CT1', location: 'Garage' })).body;
  const box = (await call('POST', '/locations/boxes', { shelf_id: shelf.id })).body;
  assert.equal(box.storage_id, 'CT1-B01');
  assert.equal(box.type_code, 'B');
  const listed = (await call('GET', `/locations/boxes/shelf/${shelf.id}`)).body;
  assert.equal(listed[0].type_code, 'B');
  assert.equal(listed[0].type_name, 'Boxes');
});

test('running the migration again keeps the types and gives untyped containers the Boxes type', async () => {
  const [shelf] = (await call('GET', '/locations/shelves')).body;
  const box = (await call('POST', '/locations/boxes', { shelf_id: shelf.id })).body;
  await exec(`UPDATE containers SET type_id = NULL WHERE id = ${isPostgresDB() ? '$1' : '?'}`, [box.id]);
  await ensureContainerTypes();
  await ensureContainerTypes();
  assert.equal((await types()).length, 1);
  const [row] = await query(`SELECT type_id FROM containers WHERE id = ${isPostgresDB() ? '$1' : '?'}`, [box.id]);
  assert.equal(row.type_id, await typeId('B'));
});

test('types can be added, renamed, validated and counted', async () => {
  const created = await call('POST', '/container-types', { code: 't', name: ' Trays ' });
  assert.equal(created.status, 201);
  assert.equal(created.body.code, 'T');
  assert.equal(created.body.name, 'Trays');

  assert.equal((await call('POST', '/container-types', { code: 'T', name: 'Again' })).status, 409);
  assert.equal((await call('POST', '/container-types', { code: 'TR', name: 'Two letters' })).status, 400);
  assert.equal((await call('POST', '/container-types', { code: '1', name: 'Digit' })).status, 400);
  assert.equal((await call('POST', '/container-types', { code: 'X', name: '  ' })).status, 400);

  const renamed = await call('PUT', `/container-types/${created.body.id}`, { name: 'Small trays' });
  assert.equal(renamed.body.name, 'Small trays');
  assert.equal(renamed.body.code, 'T');
  assert.equal((await call('PUT', `/container-types/${created.body.id}`, { code: 'B' })).status, 409);
  assert.equal((await call('PUT', '/container-types/nope', { name: 'x' })).status, 404);

  const list = await types();
  assert.deepEqual(list.map((type) => type.code), ['B', 'T']);
  assert.ok(Number(list[0].container_count) >= 1);
  assert.equal(Number(list[1].container_count), 0);
});

test('a new container takes the letter of its type, numbered per letter', async () => {
  const shelf = (await call('POST', '/locations/shelves', { shelf_code: 'CT2', location: 'Shed' })).body;
  const tray = await typeId('T');
  const preview = await call('GET', `/locations/shelves/${shelf.id}/next-container-id?type_id=${tray}`);
  assert.equal(preview.body.storage_id, 'CT2-T01');
  const first = (await call('POST', '/locations/boxes', { shelf_id: shelf.id, type_id: tray })).body;
  const second = (await call('POST', '/locations/boxes', { shelf_id: shelf.id, type_id: tray })).body;
  const box = (await call('POST', '/locations/boxes', { shelf_id: shelf.id })).body;
  assert.deepEqual([first.storage_id, second.storage_id, box.storage_id], ['CT2-T01', 'CT2-T02', 'CT2-B01']);
  assert.equal(first.type_name, 'Small trays');
  assert.equal((await call('POST', '/locations/boxes', { shelf_id: shelf.id, type_id: 'missing' })).status, 400);
  assert.equal((await call('GET', '/locations/shelves/missing/next-container-id')).status, 400);
  assert.equal((await call('GET', `/locations/shelves/${shelf.id}/next-container-id`)).body.storage_id, 'CT2-B02');
});

test('changing the letter of a type does not rename existing containers', async () => {
  const shelf = (await call('POST', '/locations/shelves', { shelf_code: 'CT3', location: 'Cellar' })).body;
  const crate = (await call('POST', '/container-types', { code: 'K', name: 'Crates' })).body;
  const box = (await call('POST', '/locations/boxes', { shelf_id: shelf.id, type_id: crate.id })).body;
  assert.equal(box.storage_id, 'CT3-K01');
  await call('PUT', `/container-types/${crate.id}`, { code: 'C' });
  const [after] = (await call('GET', `/locations/boxes/shelf/${shelf.id}`)).body;
  assert.equal(after.storage_id, 'CT3-K01');
  assert.equal(after.type_code, 'C');
  const next = (await call('POST', '/locations/boxes', { shelf_id: shelf.id, type_id: crate.id })).body;
  assert.equal(next.storage_id, 'CT3-C01');
});

test('changing the type of a container keeps its ID, or renames it when asked', async () => {
  const shelf = (await call('POST', '/locations/shelves', { shelf_code: 'CT4', location: 'Attic' })).body;
  const tray = await typeId('T');
  const box = (await call('POST', '/locations/boxes', { shelf_id: shelf.id })).body;
  assert.equal(box.storage_id, 'CT4-B01');

  const kept = await call('PUT', `/locations/boxes/${box.id}`, { box_name: 'CT4-B01', box_type: 'metal', type_id: tray });
  assert.equal(kept.body.storage_id, 'CT4-B01');
  assert.equal(kept.body.type_code, 'T');
  assert.equal(kept.body.box_type, 'metal');

  const renamed = await call('PUT', `/locations/boxes/${box.id}`, { box_name: 'CT4-B01', type_id: await typeId('B'), rename_id: true });
  assert.equal(renamed.body.storage_id, 'CT4-B01', 'the lowest free B number is B01 again once the box itself is a B');

  const moved = await call('PUT', `/locations/boxes/${box.id}`, { box_name: 'CT4-B01', type_id: tray, rename_id: true });
  assert.equal(moved.body.storage_id, 'CT4-T01');
  assert.equal(moved.body.box_name, 'CT4-T01', 'an automatic name follows the new ID');

  const named = (await call('POST', '/locations/boxes', { shelf_id: shelf.id, box_name: 'Screws' })).body;
  const renamedNamed = await call('PUT', `/locations/boxes/${named.id}`, { box_name: 'Screws', type_id: tray, rename_id: true });
  assert.equal(renamedNamed.body.storage_id, 'CT4-T02');
  assert.equal(renamedNamed.body.box_name, 'Screws', 'a name somebody typed stays');

  assert.equal((await call('PUT', `/locations/boxes/${box.id}`, { type_id: 'missing' })).status, 400);
  assert.equal((await call('PUT', '/locations/boxes/missing', { box_name: 'x' })).status, 404);
});

test('moving a container to another location keeps its letter', async () => {
  const from = (await call('POST', '/locations/shelves', { shelf_code: 'CT5', location: 'A' })).body;
  const to = (await call('POST', '/locations/shelves', { shelf_code: 'CT6', location: 'B' })).body;
  const tray = await typeId('T');
  const box = (await call('POST', '/locations/boxes', { shelf_id: from.id, type_id: tray })).body;
  const moved = await call('PUT', `/locations/boxes/${box.id}/move`, { shelf_id: to.id });
  assert.equal(moved.body.storage_id, 'CT6-T01');
  assert.equal(moved.body.type_code, 'T');
});

test('types in use cannot be deleted, the last type cannot be deleted, unused ones can', async () => {
  const tray = await typeId('T');
  const inUse = await call('DELETE', `/container-types/${tray}`);
  assert.equal(inUse.status, 409);
  assert.match(inUse.body.error, /use this type/);

  const spare = (await call('POST', '/container-types', { code: 'Z', name: 'Spare' })).body;
  assert.equal((await call('DELETE', `/container-types/${spare.id}`)).status, 200);
  assert.equal((await call('DELETE', `/container-types/${spare.id}`)).status, 404);

  // Only the last remaining type is protected, even when it is unused
  const all = await types();
  const unused = all.filter((type) => Number(type.container_count) === 0);
  for (const type of unused) await call('DELETE', `/container-types/${type.id}`);
  assert.ok((await types()).length >= 1);
  await exec('DELETE FROM entries');
  await exec('DELETE FROM photo_hotspots');
  await exec('DELETE FROM containers');
  for (const type of await types()) await call('DELETE', `/container-types/${type.id}`);
  const left = await types();
  assert.equal(left.length, 1);
  assert.equal((await call('DELETE', `/container-types/${left[0].id}`)).status, 409);
  // Put the standard types back for the tests that follow
  await ensureContainerTypes();
});

test('types can be put in a new order', async () => {
  for (const [code, name] of [['T', 'Trays'], ['D', 'Drawers']]) {
    if (!(await types()).some((type) => type.code === code)) await call('POST', '/container-types', { code, name });
  }
  const list = await types();
  const ids = list.map((type) => type.id).reverse();
  const reordered = await call('PUT', '/container-types/order', { ids });
  assert.deepEqual(reordered.body.map((type) => type.id), ids);
  assert.equal((await call('PUT', '/container-types/order', { ids: ids.slice(1) })).status, 400);
  assert.equal((await call('PUT', '/container-types/order', { ids: [ids[0], ids[0], ...ids.slice(2)] })).status, 400);
  assert.equal((await call('PUT', '/container-types/order', {})).status, 400);
  // The first type of the list is the default for new containers
  const shelf = (await call('POST', '/locations/shelves', { shelf_code: 'CT7', location: 'Order' })).body;
  const box = (await call('POST', '/locations/boxes', { shelf_id: shelf.id })).body;
  assert.equal(box.type_id, ids[0]);
});

test('backups carry the types and containers, and an old backup restores every container as a box', async () => {
  const backup = parseBackup(Buffer.from(JSON.stringify(await createBackup())));
  assert.ok(backup.tables.container_types.length >= 3);
  assert.ok(backup.tables.containers.every((row) => row.type_id));
  const before = (await call('GET', '/locations/boxes')).body.map((box) => [box.storage_id, box.type_code]).sort();

  await restoreBackup(backup);
  const after = (await call('GET', '/locations/boxes')).body.map((box) => [box.storage_id, box.type_code]).sort();
  assert.deepEqual(after, before);

  // A backup made before container types existed
  const old = JSON.parse(JSON.stringify(backup));
  delete old.tables.container_types;
  for (const row of old.tables.containers) delete row.type_id;
  old.version = 4;
  await restoreBackup(parseBackup(Buffer.from(JSON.stringify(old))));
  const restored = (await call('GET', '/locations/boxes')).body;
  assert.equal(restored.length, before.length);
  assert.ok(restored.every((box) => box.type_code === 'B'));
  assert.deepEqual((await types()).map((type) => type.code), ['B']);
});

test('merging a backup adds its containers with their types, matching types by letter', async () => {
  // Build the data to merge: a tray container in a separate location
  await call('POST', '/container-types', { code: 'T', name: 'Trays' });
  const shelf = (await call('POST', '/locations/shelves', { shelf_code: 'CT8', location: 'Merge' })).body;
  const tray = await typeId('T');
  await call('POST', '/locations/boxes', { shelf_id: shelf.id, type_id: tray });
  const backup = parseBackup(Buffer.from(JSON.stringify(await createBackup())));

  // Remove them again, drop the tray type, and merge the backup back in
  await exec(`DELETE FROM containers WHERE storage_id = 'CT8-T01'`);
  await exec(`DELETE FROM locations WHERE shelf_code = 'CT8'`);
  await exec(`DELETE FROM container_types WHERE code = 'T'`);

  const summary = await mergeBackup(backup);
  assert.equal(summary.containers, 1);
  const merged = (await call('GET', '/locations/boxes')).body.find((box) => box.storage_id === 'CT8-T01');
  assert.equal(merged.type_code, 'T');
  assert.equal(merged.type_name, 'Trays');
  assert.deepEqual((await types()).map((type) => type.code).sort(), ['B', 'T']);
});
