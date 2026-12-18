import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

const directory = await mkdtemp(path.join(os.tmpdir(), 'inventory-backup-accounts-'));
if (!process.env.DB_TYPE) process.env.DB_TYPE = 'sqlite';
process.env.DB_FILE = path.join(directory, 'inventory.db');

const { initializeDatabase, closeDatabase, exec } = await import('../db.js');
const { runMigrations } = await import('../migrations/run.js');
const { createApp } = await import('../app.js');
const { setAuditSink } = await import('../utils/audit.js');
const { AppSettings, Identity, Session, User } = await import('../models/auth.js');
const { Category } = await import('../models/index.js');
const auth = await import('../utils/auth.js');
const { BackupError, checkAccounts, createBackup, parseBackup } = await import('../utils/backup.js');

const PASSWORD = 'correct horse battery';
let server;
let base;
let audits;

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

beforeEach(async () => {
  audits = [];
  setAuditSink((line) => audits.push(JSON.parse(line)));
  for (const table of ['user_identities', 'sessions', 'users', 'app_settings']) await exec(`DELETE FROM ${table}`);
});

async function makeUser(username, role) {
  return await User.create({ username, role, password_hash: await auth.hashPassword(PASSWORD) });
}

async function admin() {
  await makeUser('boss', 'admin');
  let cookie = '';
  const call = async (method, url, body, headers = {}) => {
    const response = await fetch(base + url, { method, headers: { ...(cookie ? { cookie } : {}), ...headers }, body });
    const set = response.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return response;
  };
  const login = await call('POST', '/api/auth/login', JSON.stringify({ username: 'boss', password: PASSWORD }), { 'content-type': 'application/json' });
  assert.equal(login.status, 200);
  return call;
}

test('a normal backup leaves accounts out, even for an administrator', async () => {
  const call = await admin();
  const backup = await (await call('GET', '/api/backup')).json();
  assert.equal(backup.accounts, undefined);
  assert.equal(JSON.stringify(backup).includes('scrypt$'), false);
});

test('"include accounts" adds users with their levels, links and settings, but never sessions', async () => {
  const call = await admin();
  const ann = await makeUser('ann', 'write');
  await Identity.link({ userId: ann.id, issuer: 'https://accounts.google.com', subject: 'sub-ann', email: 'ann@gmail.com' });
  await AppSettings.set('anonymous_access', 'read');

  const response = await call('GET', '/api/backup?accounts=1');
  assert.equal(response.status, 200);
  const backup = await response.json();
  assert.deepEqual(Object.keys(backup.accounts).sort(), ['app_settings', 'user_identities', 'users']);
  const users = Object.fromEntries(backup.accounts.users.map((user) => [user.username, user]));
  assert.equal(users.ann.role, 'write');
  assert.equal(users.boss.role, 'admin');
  assert.match(users.ann.password_hash, /^scrypt\$[^$]+\$[^$]+$/, 'a salted hash');
  assert.equal(JSON.stringify(backup).includes(PASSWORD), false, 'never the password itself');
  assert.equal(backup.accounts.user_identities[0].email, 'ann@gmail.com');
  assert.deepEqual(backup.accounts.app_settings, [{ key: 'anonymous_access', value: 'read' }]);
  assert.equal(JSON.stringify(backup).includes('"sessions"'), false);
  assert.ok(audits.some((line) => line.action === 'backup.download' && line.details.include_accounts === true));
});

test('only administrators can download or restore, with or without accounts', async () => {
  await makeUser('boss', 'admin');
  await makeUser('ann', 'write');
  await AppSettings.set('login_enabled', true);
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ann', password: PASSWORD }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(`${base}/api/backup?accounts=1`, { headers: { cookie } })).status, 403);
  const restore = await fetch(`${base}/api/backup/restore?accounts=1`, { method: 'POST', headers: { cookie, 'content-type': 'application/octet-stream' }, body: '{}' });
  assert.equal(restore.status, 403);
});

test('restoring with accounts brings back users, permissions and settings, and signs everybody out', async () => {
  const call = await admin();
  const ann = await makeUser('ann', 'write');
  await AppSettings.set('anonymous_access', 'read');
  const file = await (await call('GET', '/api/backup?accounts=1')).text();

  // Things change after the backup was taken
  await User.update(ann.id, { role: 'read' });
  await makeUser('intruder', 'admin');
  await AppSettings.set('anonymous_access', 'admin');
  await Session.create({ idHash: 'leftover-session', userId: ann.id, expiresAt: Date.now() + 1e6 });

  const restored = await call('POST', '/api/backup/restore?accounts=1', file, { 'content-type': 'application/octet-stream' });
  assert.equal(restored.status, 200);
  const result = await restored.json();
  assert.equal(result.accounts_restored, true);

  const users = await User.getAll();
  assert.deepEqual(users.map((user) => `${user.username}:${user.role}`), ['ann:write', 'boss:admin']);
  assert.equal((await AppSettings.getAll()).anonymous_access, 'read');
  assert.equal(await Session.find('leftover-session'), null);
  // The old session of the administrator is gone too, so they sign in again with the restored password
  assert.equal((await call('GET', '/api/backup')).status, 403, 'now only a visitor (read access in the restored settings), so the old session is gone');
  const again = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ann', password: PASSWORD }) });
  assert.equal(again.status, 200, 'the restored password hash still works');
  assert.ok(audits.some((line) => line.action === 'backup.restore' && line.details.include_accounts === true));
});

test('restoring without the accounts box leaves accounts alone, even if the file has them', async () => {
  const call = await admin();
  const file = await (await call('GET', '/api/backup?accounts=1')).text();
  await makeUser('late-joiner', 'read');
  await Category.create('After the backup');
  const restored = await call('POST', '/api/backup/restore', file, { 'content-type': 'application/octet-stream' });
  assert.equal(restored.status, 200);
  assert.equal((await restored.json()).accounts_restored, false);
  assert.deepEqual((await User.getAll()).map((user) => user.username), ['boss', 'late-joiner']);
});

test('asking for accounts from a file that has none changes nothing', async () => {
  const call = await admin();
  const file = await (await call('GET', '/api/backup')).text();
  await Category.create('Must survive');
  const refused = await call('POST', '/api/backup/restore?accounts=1', file, { 'content-type': 'application/octet-stream' });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /does not contain accounts/);
  assert.ok((await Category.getAll()).some((category) => category.name === 'Must survive'), 'inventory data was not replaced');
  assert.equal((await User.getAll()).length, 1);
});

test('accounts without an active administrator are refused before anything is replaced', async () => {
  const call = await admin();
  const backup = await (await call('GET', '/api/backup?accounts=1')).json();
  backup.accounts.users = backup.accounts.users.map((user) => ({ ...user, disabled: 1 }));
  await Category.create('Must survive too');
  const refused = await call('POST', '/api/backup/restore?accounts=1', JSON.stringify(backup), { 'content-type': 'application/octet-stream' });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /lock everybody out/);
  assert.ok((await Category.getAll()).some((category) => category.name === 'Must survive too'));
  assert.equal((await User.getAll()).length, 1);
});

test('checkAccounts validates the shape of the accounts section', async () => {
  const good = { users: [{ username: 'a', role: 'admin', disabled: 0, password_hash: 'scrypt$x$y' }], user_identities: [], app_settings: [] };
  assert.equal(checkAccounts({ accounts: good }), good);
  assert.throws(() => checkAccounts({}), BackupError);
  assert.throws(() => checkAccounts({ accounts: { ...good, users: 'nope' } }), /valid account data for "users"/);
  assert.throws(() => checkAccounts({ accounts: { ...good, app_settings: [1] } }), /valid account data for "app_settings"/);
  assert.throws(() => checkAccounts({ accounts: { ...good, users: [{ username: 'a', role: 'admin', disabled: 0, password_hash: null }] } }), /lock everybody out/);
  assert.throws(() => checkAccounts({ accounts: { ...good, users: [{ username: 'a', role: 'write', disabled: 0, password_hash: 'x' }] } }), /lock everybody out/);
  const backup = parseBackup(Buffer.from(JSON.stringify(await createBackup({ includeAccounts: true }))));
  assert.ok(backup.accounts);
});
