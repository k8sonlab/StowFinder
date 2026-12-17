import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import express from 'express';

const directory = await mkdtemp(path.join(os.tmpdir(), 'inventory-api-'));
process.env.DB_TYPE = 'sqlite';
process.env.DB_FILE = path.join(directory, 'inventory.db');

const { initializeDatabase, closeDatabase } = await import('../db.js');
const { runMigrations } = await import('../migrations/run.js');
const { errorHandler } = await import('../utils/httpErrors.js');
const routes = {
  items: (await import('../routes/items.js')).default,
  categories: (await import('../routes/categories.js')).default,
  locations: (await import('../routes/locations.js')).default,
  enums: (await import('../routes/enums.js')).default,
  photos: (await import('../routes/photos.js')).default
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

async function call(method, url, body, headers = {}) {
  const isRaw = Buffer.isBuffer(body);
  const response = await fetch(base + url, {
    method,
    headers: body === undefined || isRaw ? headers : { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : isRaw ? body : JSON.stringify(body)
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, json, text, headers: response.headers };
}

test('categories can be created, listed and deleted', async () => {
  const created = await call('POST', '/categories', { name: 'Fasteners' });
  assert.equal(created.status, 201);
  assert.equal((await call('GET', '/categories')).json.some((c) => c.name === 'Fasteners'), true);
  assert.equal((await call('DELETE', `/categories/${created.json.id}`)).status, 200);
  assert.equal((await call('GET', '/categories')).json.some((c) => c.name === 'Fasteners'), false);
});

test('field options can be listed, added and removed', async () => {
  assert.equal((await call('GET', '/enums/types')).status, 200);
  assert.equal((await call('POST', '/enums/type/screw_material/value', {})).status, 400);
  assert.equal((await call('POST', '/enums/type/screw_material/value', { value: 'Brass' })).status, 200);
  assert.equal((await call('GET', '/enums/type/screw_material')).json.some((v) => v.value === 'Brass' || v === 'Brass'), true);
  assert.equal((await call('DELETE', '/enums/type/screw_material/value/Brass')).status, 200);
});

test('shelves and boxes: create, edit, move, delete', async () => {
  const a = await call('POST', '/locations/shelves', { shelf_code: 'RA', location: 'Garage', notes: 'n' });
  const b = await call('POST', '/locations/shelves', { shelf_code: 'RB', location: 'Shed' });
  assert.equal(a.status, 201);
  // creating an existing shelf code returns the existing shelf instead of a duplicate
  assert.equal((await call('POST', '/locations/shelves', { shelf_code: 'RA' })).json.id, a.json.id);
  assert.equal((await call('GET', '/locations/shelves')).json.length >= 2, true);
  assert.equal((await call('PUT', `/locations/shelves/${a.json.id}`, { location: 'Cellar', notes: '' })).json.location, 'Cellar');
  assert.equal((await call('PUT', '/locations/shelves/nope', { location: 'x' })).status, 404);

  const box = await call('POST', '/locations/boxes', { shelf_id: a.json.id, box_name: 'Screws' });
  assert.equal(box.status, 201);
  assert.equal((await call('POST', '/locations/boxes', { shelf_id: 'nope' })).status, 400);
  assert.equal((await call('GET', '/locations/boxes')).json.some((x) => x.id === box.json.id), true);
  assert.equal((await call('GET', `/locations/boxes/shelf/${a.json.id}`)).json.length, 1);
  assert.equal((await call('PUT', `/locations/boxes/${box.json.id}`, { box_name: 'Bolts', box_type: 'Small' })).json.box_name, 'Bolts');
  assert.equal((await call('PUT', '/locations/boxes/nope', { box_name: 'x' })).status, 404);

  assert.equal((await call('PUT', `/locations/boxes/${box.json.id}/move`, {})).status, 400);
  const moved = await call('PUT', `/locations/boxes/${box.json.id}/move`, { shelf_id: b.json.id });
  assert.equal(moved.json.storage_id, 'RB-B01');
  assert.equal((await call('PUT', '/locations/boxes/nope/move', { shelf_id: b.json.id })).status, 404);

  assert.equal((await call('DELETE', `/locations/boxes/${box.json.id}`)).status, 200);
  assert.equal((await call('GET', '/locations/boxes')).json.some((x) => x.id === box.json.id), false);
});

const KINDS = [
  { source_type: 'screw', create: { name: 'M3 bolt', size: 'M3', length: '10' }, change: { name: 'M4 bolt' } },
  { source_type: 'nut', create: { name: 'M3 nut', size: 'M3', has_washer: true }, change: { name: 'M4 nut' } },
  { source_type: 'bearing', create: { name: '608', type: 'Ball', flanged: true }, change: { name: '609' } },
  { source_type: 'washer_bearing', create: { name: 'Washer', category: 'Washer', inner_diameter: '3' }, change: { name: 'Washer 2' } },
  { source_type: 'oil_paste', create: { name: 'Grease', company: 'Acme' }, change: { name: 'Oil' } },
  { source_type: 'battery', create: { size: 'AA', company: 'Acme', rechargeable: true, expiration_date: '2030-01-01' }, change: { size: 'AAA' } },
  { source_type: 'other_item', create: { item_type: 'Tool', name: 'Pliers' }, change: { name: 'Wrench' } },
  { source_type: 'rc_part', create: { name: 'Servo', company: 'Acme', model: 'S1' }, change: { name: 'Servo 2' } },
  { source_type: 'cable', create: { name: 'USB-C' }, change: { name: 'USB-A' } }
];

for (const kind of KINDS) {
  test(`${kind.source_type}: create, list, edit, change quantity and delete`, async () => {
    const created = await call('POST', '/items', { ...kind.create, source_type: kind.source_type, quantity: 5 });
    assert.equal(created.status, 201, created.text);
    const id = created.json.id;

    assert.equal((await call('GET', '/items')).json.some((item) => item.id === id), true);
    const updated = await call('PUT', `/items/${id}`, { ...kind.create, ...kind.change, source_type: kind.source_type, quantity: 7 });
    assert.equal(updated.status, 200, updated.text);
    assert.equal((await call('PUT', '/items/missing', { ...kind.change, source_type: kind.source_type })).status, 404);

    const patched = await call('PATCH', `/items/${id}/quantity`, { source_type: kind.source_type, quantity: 9, expected_quantity: 7 });
    assert.equal(patched.status, 200, patched.text);
    const conflict = await call('PATCH', `/items/${id}/quantity`, { source_type: kind.source_type, quantity: 1, expected_quantity: 7 });
    assert.equal(conflict.status, 409);

    assert.equal((await call('DELETE', `/items/${id}?source_type=${kind.source_type}`)).status, 200);
    assert.equal((await call('GET', '/items')).json.some((item) => item.id === id), false);
  });
}

test('generic items can be read by id and filtered; bad input is rejected', async () => {
  const created = await call('POST', '/items', { name: 'Thing', item_type: 'Misc', category_id: null, box_id: null, quantity: 2 });
  assert.equal(created.status, 201, created.text);
  assert.equal((await call('GET', `/items/${created.json.id}`)).json.name, 'Thing');
  assert.equal((await call('GET', '/items/nope')).status, 404);
  assert.equal((await call('GET', '/items?search=Thing')).json.length >= 1, true);
  assert.equal((await call('POST', '/items', { name: 'x', quantity: -1 })).status, 400);
  assert.equal((await call('POST', '/items', { name: 'x', quantity: 1.5 })).status, 400);
  assert.equal((await call('PATCH', `/items/${created.json.id}/quantity`, { source_type: 'bogus', quantity: 1, expected_quantity: 2 })).status, 400);
  assert.equal((await call('PATCH', '/items/nope/quantity', { source_type: 'screw', quantity: 1, expected_quantity: 0 })).status, 404);
  assert.equal((await call('PUT', `/items/${created.json.id}`, { name: 'Renamed', item_type: 'Misc', category_id: null, box_id: null, quantity: 3 })).status, 200);
  assert.equal((await call('GET', `/items/${created.json.id}`)).json.quantity, 3);
  assert.equal((await call('DELETE', `/items/${created.json.id}`)).status, 200);
});

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]);

test('photo routes: upload, view with caching, rename, squares, replace, delete', async () => {
  assert.equal((await call('POST', '/photos?caption=x', Buffer.from('not an image'), { 'content-type': 'application/octet-stream' })).status, 400);
  assert.equal((await call('POST', '/photos', Buffer.alloc(0), { 'content-type': 'application/octet-stream' })).status, 400);
  assert.equal((await call('POST', `/photos?caption=${'a'.repeat(300)}`, JPEG, { 'content-type': 'image/jpeg' })).status, 400);

  const up = await call('POST', '/photos?caption=Wall', JPEG, { 'content-type': 'image/jpeg' });
  assert.equal(up.status, 201);
  const id = up.json.id;
  assert.equal((await call('GET', '/photos')).json[0].caption, 'Wall');

  const image = await fetch(`${base}/photos/${id}/image`);
  assert.equal(image.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), JPEG);
  const etag = image.headers.get('etag');
  assert.equal((await fetch(`${base}/photos/${id}/image`, { headers: { 'if-none-match': etag } })).status, 304);
  assert.equal((await call('GET', '/photos/nope/image')).status, 404);

  assert.equal((await call('PUT', `/photos/${id}`, { caption: 'Renamed' })).json.caption, 'Renamed');
  assert.equal((await call('PUT', '/photos/nope', { caption: 'x' })).status, 404);

  const shelf = (await call('POST', '/locations/shelves', { shelf_code: 'RP', location: 'L' })).json;
  const saved = await call('PUT', `/photos/${id}/hotspots`, { hotspots: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.2, target_type: 'shelf', target_id: shelf.id }] });
  assert.equal(saved.status, 200, saved.text);
  assert.equal((await call('PUT', `/photos/${id}/hotspots`, { hotspots: 'nope' })).status, 400);
  assert.equal((await call('PUT', '/photos/nope/hotspots', { hotspots: [] })).status, 404);
  const detail = await call('GET', `/photos/${id}`);
  assert.equal(detail.json.hotspots.length, 1);
  assert.equal((await call('GET', '/photos/nope')).status, 404);
  assert.equal((await call('GET', '/photos/locator')).json[0].code, 'RP');
  assert.equal((await call('GET', `/photos/by-target/shelf/${shelf.id}`)).json.length, 1);
  assert.equal((await call('GET', '/photos/by-target/bogus/x')).status, 400);

  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
  const replaced = await call('PUT', `/photos/${id}/image`, png, { 'content-type': 'image/png' });
  assert.equal(replaced.json.version, 2);
  assert.equal((await call('PUT', '/photos/nope/image', png, { 'content-type': 'image/png' })).status, 404);
  assert.equal((await call('PUT', `/photos/${id}/image`, Buffer.from('x'), { 'content-type': 'image/png' })).status, 400);

  assert.equal((await call('DELETE', `/photos/${id}`)).status, 200);
  assert.equal((await call('DELETE', `/photos/${id}`)).status, 404);
});

test('shelves can be renamed, emptied into another shelf and deleted', async () => {
  const a = (await call('POST', '/locations/shelves', { shelf_code: 'QA', location: 'One' })).json;
  const b = (await call('POST', '/locations/shelves', { shelf_code: 'QB', location: 'Two' })).json;
  const box = (await call('POST', '/locations/boxes', { shelf_id: a.id })).json;
  assert.equal(box.storage_id, 'QA-B01');

  const renamed = await call('PUT', `/locations/shelves/${a.id}`, { shelf_code: 'QX', location: 'One', notes: '' });
  assert.equal(renamed.status, 200, renamed.text);
  assert.equal(renamed.json.shelf_code, 'QX');
  assert.equal((await call('GET', `/locations/boxes/shelf/${a.id}`)).json[0].storage_id, 'QX-B01');
  assert.equal((await call('PUT', '/locations/shelves/nope', { shelf_code: 'ZZ' })).status, 404);
  assert.equal((await call('PUT', `/locations/shelves/${a.id}`, { shelf_code: 'QB' })).status, 400);

  assert.equal((await call('PUT', `/locations/shelves/${a.id}/move-boxes`, {})).status, 400);
  assert.equal((await call('PUT', '/locations/shelves/nope/move-boxes', { shelf_id: b.id })).status, 404);
  assert.equal((await call('PUT', `/locations/shelves/${a.id}/move-boxes`, { shelf_id: a.id })).status, 400);
  const moved = await call('PUT', `/locations/shelves/${a.id}/move-boxes`, { shelf_id: b.id });
  assert.equal(moved.status, 200, moved.text);
  assert.equal((await call('GET', `/locations/boxes/shelf/${b.id}`)).json.length, 1);

  assert.equal((await call('DELETE', `/locations/shelves/${a.id}`)).status, 200);
  assert.equal((await call('DELETE', `/locations/shelves/${b.id}`)).status, 400);
  assert.equal((await call('DELETE', '/locations/shelves/nope')).status, 404);
});
