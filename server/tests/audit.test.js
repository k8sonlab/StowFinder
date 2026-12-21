import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import express from 'express';

const directory = await mkdtemp(path.join(os.tmpdir(), 'inventory-audit-'));
process.env.DB_TYPE = 'sqlite';
process.env.DB_FILE = path.join(directory, 'inventory.db');

const { initializeDatabase, closeDatabase } = await import('../db.js');
const { runMigrations } = await import('../migrations/run.js');
const { createApp } = await import('../app.js');
const { auditLog, setAuditSink, writeAudit } = await import('../utils/audit.js');
const { accessLog, requestIdFor, clip } = await import('../utils/logging.js');
const { findAuditAction } = await import('../utils/auditActions.js');

let server;
let base;
let lines;
const audits = () => lines.filter((entry) => entry.type === 'audit');
const lastAudit = () => audits().at(-1);

before(async () => {
  await initializeDatabase();
  await runMigrations();
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  setAuditSink(null);
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  await closeDatabase();
  await rm(directory, { recursive: true });
});

beforeEach(() => {
  lines = [];
  setAuditSink((line) => lines.push(JSON.parse(line)));
});

async function call(method, url, body, headers = {}) {
  const raw = Buffer.isBuffer(body);
  const response = await fetch(base + url, {
    method,
    headers: body === undefined || raw ? headers : { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body)
  });
  const text = await response.text();
  return { status: response.status, json: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : null, headers: response.headers };
}

test('a successful change is recorded with what was done, to what, and by whom', async () => {
  const created = await call('POST', '/api/categories', { name: 'Audited' }, { 'user-agent': 'audit-test', 'x-forwarded-for': '203.0.113.9' });
  const entry = lastAudit();
  assert.equal(entry.type, 'audit');
  assert.equal(entry.action, 'category.create');
  assert.equal(entry.outcome, 'success');
  assert.equal(entry.status, 201);
  assert.equal(entry.resource, 'category');
  assert.equal(entry.resource_id, created.json.id);
  assert.deepEqual(entry.details, { name: 'Audited' });
  assert.deepEqual(entry.actor, { type: 'anonymous', ip: '127.0.0.1', forwarded_for: '203.0.113.9', user_agent: 'audit-test' });
  assert.ok(Date.parse(entry.timestamp));
  assert.ok(entry.duration_ms >= 0);
  assert.equal(entry.request_id, created.headers.get('x-request-id'));

  await call('DELETE', `/api/categories/${created.json.id}`);
  assert.equal(lastAudit().action, 'category.delete');
  assert.equal(lastAudit().resource_id, created.json.id);
});

test('failed attempts are recorded with the reason, including refused content types', async () => {
  await call('PUT', '/api/locations/boxes/nope/move', { shelf_id: 's' });
  assert.equal(lastAudit().action, 'box.move');
  assert.equal(lastAudit().outcome, 'failure');
  assert.equal(lastAudit().status, 404);
  assert.equal(lastAudit().reason, 'Container not found');
  assert.equal(lastAudit().details.to_shelf_id, 's');

  const refused = await fetch(`${base}/api/backup/restore`, { method: 'POST', headers: { 'content-type': 'text/plain', origin: 'https://evil.example' }, body: 'x' });
  assert.equal(refused.status, 415);
  assert.equal(lastAudit().action, 'backup.restore');
  assert.equal(lastAudit().outcome, 'failure');
  assert.equal(lastAudit().status, 415);
});

test('items: create, quantity change (old and new), update fields and delete', async () => {
  const created = await call('POST', '/api/items', { source_type: 'screw', name: 'M3 bolt', quantity: 5, notes: 'secret note' });
  assert.equal(created.status, 201);
  assert.deepEqual(lastAudit().details, { source_type: 'screw', name: 'M3 bolt', quantity: 5 });
  const id = lastAudit().resource_id;
  assert.equal(id, created.json.id);

  await call('PATCH', `/api/items/${id}/quantity`, { source_type: 'screw', quantity: 9, expected_quantity: 5 });
  assert.equal(lastAudit().action, 'item.quantity_change');
  assert.deepEqual(lastAudit().details, { source_type: 'screw', from: 5, to: 9 });
  await call('PATCH', `/api/items/${id}/quantity`, { source_type: 'screw', quantity: 1, expected_quantity: 5 });
  assert.equal(lastAudit().outcome, 'failure');
  assert.equal(lastAudit().status, 409);

  await call('PUT', `/api/items/${id}`, { source_type: 'screw', name: 'M4 bolt', quantity: 9, notes: 'another secret' });
  assert.equal(lastAudit().action, 'item.update');
  assert.deepEqual(lastAudit().details.changed_fields, ['name', 'quantity', 'source_type']);

  await call('DELETE', `/api/items/${id}?source_type=screw`);
  assert.equal(lastAudit().action, 'item.delete');
  assert.equal(lastAudit().details.source_type, 'screw');
  assert.equal(JSON.stringify(lines).includes('secret'), false, 'notes are never logged');
});

test('shelves, boxes and field options', async () => {
  const shelf = (await call('POST', '/api/locations/shelves', { shelf_code: 'AU', location: 'Cellar' })).json;
  assert.equal(lastAudit().action, 'shelf.create');
  assert.deepEqual(lastAudit().details, { shelf_code: 'AU' });
  const other = (await call('POST', '/api/locations/shelves', { shelf_code: 'AV', location: 'Shed' })).json;
  const box = (await call('POST', '/api/locations/boxes', { shelf_id: shelf.id })).json;
  assert.equal(lastAudit().action, 'box.create');
  assert.equal(lastAudit().resource_id, box.id);

  await call('PUT', `/api/locations/boxes/${box.id}`, { box_name: 'Bolts', box_type: 'Small' });
  assert.deepEqual(lastAudit().details.changed_fields, ['box_name', 'box_type']);
  await call('PUT', `/api/locations/boxes/${box.id}/move`, { shelf_id: other.id });
  assert.equal(lastAudit().action, 'box.move');
  assert.equal(lastAudit().details.to_shelf_id, other.id);
  await call('PUT', `/api/locations/shelves/${shelf.id}`, { shelf_code: 'AW', location: 'Cellar' });
  assert.equal(lastAudit().action, 'shelf.update');
  assert.equal(lastAudit().details.new_shelf_code, 'AW');
  await call('PUT', `/api/locations/shelves/${other.id}/move-boxes`, { shelf_id: shelf.id });
  assert.equal(lastAudit().action, 'shelf.move_boxes');
  await call('DELETE', `/api/locations/boxes/${box.id}`);
  assert.equal(lastAudit().action, 'box.delete');
  await call('DELETE', `/api/locations/shelves/${shelf.id}`);
  assert.equal(lastAudit().action, 'shelf.delete');

  await call('POST', '/api/enums/type/screw_material/value', { value: 'Brass & Co' });
  assert.equal(lastAudit().action, 'enum.create');
  assert.deepEqual(lastAudit().details, { enum_type: 'screw_material', value: 'Brass & Co' });
  await call('DELETE', '/api/enums/type/screw_material/value/Brass%20%26%20Co');
  assert.equal(lastAudit().action, 'enum.delete');
  assert.deepEqual(lastAudit().details, { enum_type: 'screw_material', value: 'Brass & Co' });
});

test('photos: upload, rename, squares, replace and delete, without the picture itself', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]);
  const up = await call('POST', '/api/photos?caption=Wall', jpeg, { 'content-type': 'image/jpeg' });
  assert.equal(lastAudit().action, 'photo.upload');
  assert.deepEqual(lastAudit().details, { caption: 'Wall', size_bytes: jpeg.length });
  const id = up.json.id;
  await call('PUT', `/api/photos/${id}`, { caption: 'Renamed' });
  assert.equal(lastAudit().action, 'photo.rename');
  await call('PUT', `/api/photos/${id}/hotspots`, { hotspots: [{ x: 0, y: 0, w: 0.5, h: 0.5 }] });
  assert.deepEqual(lastAudit().details, { squares: 1 });
  await call('PUT', `/api/photos/${id}/image`, jpeg, { 'content-type': 'image/jpeg' });
  assert.equal(lastAudit().action, 'photo.replace_image');
  await call('DELETE', `/api/photos/${id}`);
  assert.equal(lastAudit().action, 'photo.delete');
  assert.equal(lastAudit().resource_id, id);
  const logged = JSON.stringify(lines);
  assert.equal(logged.includes(jpeg.toString('base64')) || logged.includes(jpeg.toString('hex')), false, 'picture bytes are never logged');
});

test('downloading and restoring a backup are audited; restoring records only counts', async () => {
  const download = await fetch(`${base}/api/backup`);
  const backupText = await download.text();
  assert.equal(lastAudit().action, 'backup.download');
  assert.equal(lastAudit().outcome, 'success');

  const restore = await fetch(`${base}/api/backup/restore`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: backupText });
  assert.equal(restore.status, 200);
  assert.equal(lastAudit().action, 'backup.restore');
  assert.equal(typeof lastAudit().details.restored, 'object');
  assert.ok('items' in lastAudit().details.restored);
  assert.ok(JSON.stringify(lastAudit()).length < 2000, 'the backup contents are not logged');
});

test('reads and health checks are not audited, and unknown writes still leave a trace', async () => {
  await call('GET', '/api/items');
  await call('GET', '/api/categories');
  await call('GET', '/api/health');
  await call('OPTIONS', '/api/items');
  assert.equal(audits().length, 0);

  await call('POST', '/api/not-a-route', { a: 1 });
  assert.equal(lastAudit().action, 'api.write');
  assert.equal(lastAudit().outcome, 'failure');
  assert.equal(lastAudit().status, 404);
  assert.deepEqual(lastAudit().details, { method: 'POST', path: '/api/not-a-route' });
});

test('a malformed body is audited as a failure too', async () => {
  const response = await fetch(`${base}/api/categories`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
  assert.equal(response.status, 400);
  assert.equal(lastAudit().action, 'category.create');
  assert.equal(lastAudit().outcome, 'failure');
});

test('request ids: a sane id from the proxy is kept, anything else is replaced', async () => {
  const kept = await call('GET', '/api/health', undefined, { 'x-request-id': 'abc-123_DEF.456' });
  assert.equal(kept.headers.get('x-request-id'), 'abc-123_DEF.456');
  const replaced = await call('GET', '/api/health', undefined, { 'x-request-id': 'bad id with spaces <script>' });
  assert.notEqual(replaced.headers.get('x-request-id'), 'bad id with spaces <script>');
  assert.match(replaced.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
  assert.match(requestIdFor({ headers: {} }), /^[0-9a-f-]{36}$/);
  assert.equal(requestIdFor({ headers: { 'x-request-id': ['a', 'b'] } }).length, 36);
  assert.equal(clip('x'.repeat(500)).length, 200);
  assert.equal(clip(''), undefined);
  assert.equal(clip(undefined), undefined);
});

test('the audit line carries the same request id as the access line, and the access line gains context', async () => {
  const original = console.log;
  const written = [];
  console.log = (line) => { try { written.push(JSON.parse(line)); } catch { original(line); } };
  setAuditSink(null);
  try {
    const response = await fetch(`${base}/api/categories`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'ua-test', 'x-forwarded-for': '198.51.100.7' }, body: JSON.stringify({ name: 'Linked' }) });
    await response.text();
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    console.log = original;
  }
  const access = written.find((entry) => entry.type === 'access' && entry.method === 'POST');
  const audit = written.find((entry) => entry.type === 'audit');
  assert.ok(access && audit);
  assert.equal(access.request_id, audit.request_id);
  assert.equal(access.user_agent, 'ua-test');
  assert.equal(access.forwarded_for, '198.51.100.7');
  assert.ok(access.bytes > 0);
});

test('an actor set by a future login is recorded instead of the network address', async () => {
  const app = express();
  app.use(accessLog);
  app.use((req, res, next) => { req.actor = { type: 'user', id: 'u1' }; next(); });
  app.use(auditLog);
  app.delete('/api/items/:id', (req, res) => res.json({ message: 'ok' }));
  const local = app.listen(0, '127.0.0.1');
  await once(local, 'listening');
  try {
    await fetch(`http://127.0.0.1:${local.address().port}/api/items/7`, { method: 'DELETE' });
  } finally {
    await new Promise((resolve) => { local.close(resolve); local.closeAllConnections(); });
  }
  assert.deepEqual(lastAudit().actor, { type: 'user', id: 'u1' });
});

test('an aborted request is audited once as aborted', async () => {
  const { EventEmitter } = await import('node:events');
  const res = new EventEmitter();
  res.writableFinished = false;
  res.statusCode = 200;
  res.json = () => {};
  auditLog({ method: 'DELETE', originalUrl: '/api/items/9', headers: {}, socket: { remoteAddress: '10.0.0.1' }, query: {} }, res, () => {});
  res.emit('close');
  res.emit('finish');
  assert.equal(audits().length, 1);
  assert.equal(lastAudit().outcome, 'aborted');
  assert.equal(lastAudit().status, undefined);
});

test('findAuditAction matches by method and path only', () => {
  assert.equal(findAuditAction('GET', '/api/items'), null);
  assert.equal(findAuditAction('DELETE', '/api/items/abc').action, 'item.delete');
  assert.equal(findAuditAction('PUT', '/api/photos/abc/hotspots').action, 'photo.save_squares');
  assert.equal(findAuditAction('GET', '/api/backup').action, 'backup.download');
  assert.equal(findAuditAction('DELETE', '/api/items/a/quantity'), null);
});

test('writeAudit adds the type and a timestamp', () => {
  writeAudit({ action: 'x.y', outcome: 'success' });
  assert.deepEqual(Object.keys(lastAudit()).slice(0, 3), ['type', 'timestamp', 'action']);
});
