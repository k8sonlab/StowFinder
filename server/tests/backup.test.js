import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import express from 'express';

const directory = await mkdtemp(path.join(os.tmpdir(), 'inventory-backup-'));
process.env.DB_TYPE = 'sqlite';
process.env.DB_FILE = path.join(directory, 'inventory.db');

const { initializeDatabase, closeDatabase, query, exec } = await import('../db.js');
const { runMigrations } = await import('../migrations/run.js');
const { default: backupRoutes } = await import('../routes/backup.js');

let server;
let base;

before(async () => {
  await initializeDatabase();
  await runMigrations();
  const app = express();
  app.use(express.json());
  app.use('/api/backup', backupRoutes);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}/api/backup`;
});

after(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  await closeDatabase();
  await rm(directory, { recursive: true });
});

const upload = (body) => fetch(`${base}/restore`, {
  method: 'POST',
  headers: { 'content-type': 'application/octet-stream' },
  body
});
const names = async () => (await query('SELECT name FROM screws ORDER BY name')).map((row) => row.name);

test('a downloaded backup restores the data it was taken from, and invalid files change nothing', async () => {
  await exec("INSERT INTO locations (id, shelf_code, location) VALUES ('s1', 'S1', 'Shelf')");
  await exec("INSERT INTO containers (id, shelf_id, storage_id) VALUES ('b1', 's1', 'S1-B01')");
  await exec("INSERT INTO screws (id, name, size, box_id, quantity) VALUES ('a', 'Keep me', 'M3', 'b1', 4)");

  const download = await fetch(base);
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-disposition'), /^attachment; filename="inventory-backup-.*\.json"$/);
  const backup = await download.text();
  assert.equal(JSON.parse(backup).appVersion, 'dev');
  assert.equal(JSON.parse(backup).version, 4);

  await exec("INSERT INTO screws (id, name, size, box_id, quantity) VALUES ('b', 'Added later', 'M4', 'b1', 1)");
  await exec("DELETE FROM screws WHERE id = 'a'");
  assert.deepEqual(await names(), ['Added later']);

  const restored = await upload(backup);
  assert.equal(restored.status, 200);
  assert.deepEqual(await names(), ['Keep me']);
  assert.equal((await query("SELECT quantity FROM screws WHERE id = 'a'"))[0].quantity, 4);
  assert.equal((await query('SELECT storage_id FROM containers'))[0].storage_id, 'S1-B01');

  const partial = JSON.parse(backup);
  delete partial.tables.nuts;
  const otherDb = { ...JSON.parse(backup), dbType: 'postgres' };
  const failing = JSON.parse(backup);
  failing.tables.screws.push({ id: 'dup', name: 'x' }, { id: 'dup', name: 'y' });
  for (const body of ['not json', '{"format":"other"}', JSON.stringify(partial), JSON.stringify(otherDb), JSON.stringify(failing)]) {
    const response = await upload(body);
    assert.equal(response.status, 400);
    assert.ok((await response.json()).error);
    assert.deepEqual(await names(), ['Keep me']);
  }

  assert.equal((await fetch(`${base}/restore`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' } })).status, 400);
});

test('cables are backed up, and backups made before cables existed still restore', async () => {
  await exec("INSERT INTO cables (id, cable_type, end_a, end_b, box_id, quantity) VALUES ('c1', 'USB', 'USB-A', 'USB-C', 'b1', 2)");
  const backup = await (await fetch(base)).text();
  assert.equal(JSON.parse(backup).tables.cables.length, 1);

  await exec("DELETE FROM cables WHERE id = 'c1'");
  assert.equal((await upload(backup)).status, 200);
  assert.equal((await query("SELECT cable_type FROM cables WHERE id = 'c1'"))[0].cable_type, 'USB');

  const legacy = JSON.parse(backup);
  delete legacy.tables.cables;
  assert.equal((await upload(JSON.stringify(legacy))).status, 200);
  assert.equal((await query('SELECT id FROM cables')).length, 0);
});

test('a backup records the app version from APP_VERSION', async () => {
  process.env.APP_VERSION = '1.0.5';
  try {
    const response = await fetch(base);
    assert.equal((await response.json()).appVersion, '1.0.5');
  } finally {
    delete process.env.APP_VERSION;
  }
});
