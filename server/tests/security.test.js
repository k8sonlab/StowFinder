import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const directory = await mkdtemp(path.join(os.tmpdir(), 'inventory-security-'));
process.env.DB_TYPE = 'sqlite';
process.env.DB_FILE = path.join(directory, 'inventory.db');

const { initializeDatabase, closeDatabase } = await import('../db.js');
const { runMigrations } = await import('../migrations/run.js');
const { createApp, corsOriginsFromEnv } = await import('../app.js');
const { requireContentType } = await import('../utils/requireContentType.js');

let server;
let base;

async function start(env = {}) {
  const previous = process.env.CORS_ORIGINS;
  if (env.CORS_ORIGINS === undefined) delete process.env.CORS_ORIGINS; else process.env.CORS_ORIGINS = env.CORS_ORIGINS;
  const app = createApp();
  if (previous === undefined) delete process.env.CORS_ORIGINS; else process.env.CORS_ORIGINS = previous;
  const instance = app.listen(0, '127.0.0.1');
  await once(instance, 'listening');
  return { instance, url: `http://127.0.0.1:${instance.address().port}` };
}
const stop = (instance) => new Promise((resolve) => { instance.close(resolve); instance.closeAllConnections(); });

before(async () => {
  await initializeDatabase();
  await runMigrations();
  ({ instance: server, url: base } = await start());
});

after(async () => {
  await stop(server);
  await closeDatabase();
  await rm(directory, { recursive: true });
});

const EVIL = 'https://evil.example';

test('other websites get no CORS access by default, so they cannot read or change data', async () => {
  const read = await fetch(`${base}/api/categories`, { headers: { origin: EVIL } });
  assert.equal(read.headers.get('access-control-allow-origin'), null);
  const preflight = await fetch(`${base}/api/categories/x`, {
    method: 'OPTIONS',
    headers: { origin: EVIL, 'access-control-request-method': 'DELETE' }
  });
  assert.equal(preflight.headers.get('access-control-allow-origin'), null);
  assert.equal(preflight.headers.get('access-control-allow-methods'), null);
});

test('CORS_ORIGINS opens the API to exactly the listed origins', async () => {
  assert.deepEqual(corsOriginsFromEnv(' https://a.example , ,https://b.example '), ['https://a.example', 'https://b.example']);
  assert.deepEqual(corsOriginsFromEnv(''), []);
  assert.deepEqual(corsOriginsFromEnv(undefined), []);
  const { instance, url } = await start({ CORS_ORIGINS: 'https://app.example' });
  try {
    const allowed = await fetch(`${url}/api/health`, { headers: { origin: 'https://app.example' } });
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://app.example');
    const denied = await fetch(`${url}/api/health`, { headers: { origin: EVIL } });
    assert.notEqual(denied.headers.get('access-control-allow-origin'), EVIL);
    assert.notEqual(denied.headers.get('access-control-allow-origin'), '*');
  } finally {
    await stop(instance);
  }
});

test('responses carry security headers and do not advertise Express', async () => {
  const response = await fetch(`${base}/api/health`);
  assert.equal(response.headers.get('x-powered-by'), null);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(response.headers.get('x-frame-options'));
  assert.ok(response.headers.get('content-security-policy'));
});

test('restore refuses the content types a cross-site form can send without a preflight', async () => {
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
    const response = await fetch(`${base}/api/backup/restore`, { method: 'POST', headers: { 'content-type': type, origin: EVIL }, body: '{}' });
    assert.equal(response.status, 415, type);
  }
  const noType = await fetch(`${base}/api/backup/restore`, { method: 'POST', body: '{}' });
  assert.equal(noType.status, 415);
  // a real upload type still reaches the backup check
  const ok = await fetch(`${base}/api/backup/restore`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: '{}' });
  assert.equal(ok.status, 400);
  assert.match((await ok.json()).error, /not a valid inventory backup/);
});

test('photo uploads refuse content types a cross-site form can send', async () => {
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
    const response = await fetch(`${base}/api/photos`, { method: 'POST', headers: { 'content-type': type }, body: 'x' });
    assert.equal(response.status, 415, type);
  }
  const replace = await fetch(`${base}/api/photos/any/image`, { method: 'PUT', headers: { 'content-type': 'text/plain' }, body: 'x' });
  assert.equal(replace.status, 415);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const ok = await fetch(`${base}/api/photos?caption=ok`, { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: jpeg });
  assert.equal(ok.status, 201);
});

test('a malformed JSON body gets a plain message, not the parser internals', async () => {
  const response = await fetch(`${base}/api/categories`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'The request body is not valid JSON.' });
});

test('requireContentType ignores case and parameters', () => {
  const check = requireContentType(['image/jpeg']);
  let passed = false;
  check({ headers: { 'content-type': 'Image/JPEG; charset=binary' } }, {}, () => { passed = true; });
  assert.equal(passed, true);
});
