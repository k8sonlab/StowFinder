import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

const directory = await mkdtemp(path.join(os.tmpdir(), 'inventory-auth-'));
if (!process.env.DB_TYPE) process.env.DB_TYPE = 'sqlite';
process.env.DB_FILE = path.join(directory, 'inventory.db');

const { initializeDatabase, closeDatabase, exec } = await import('../db.js');
const { runMigrations } = await import('../migrations/run.js');
const { createApp } = await import('../app.js');
const { setAuditSink } = await import('../utils/audit.js');
const { AppSettings, Session, User } = await import('../models/auth.js');
const auth = await import('../utils/auth.js');

let server;
let base;
let audits;
const PASSWORD = 'correct horse battery';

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
  await exec('DELETE FROM sessions');
  await exec('DELETE FROM users');
  await exec('DELETE FROM app_settings');
  auth.resetLoginThrottle();
});

// A tiny browser: keeps the session cookie between calls
function client() {
  let cookie = '';
  const api = async (method, url, body, headers = {}) => {
    const response = await fetch(base + url, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const set = response.headers.get('set-cookie');
    if (set) cookie = set.startsWith(`${auth.COOKIE_NAME}=;`) || /Max-Age=0/.test(set) ? '' : set.split(';')[0];
    const text = await response.text();
    return { status: response.status, headers: response.headers, json: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : null, setCookie: set };
  };
  return Object.assign(api, { cookie: () => cookie });
}

async function makeUser(username, role, password = PASSWORD) {
  return await User.create({ username, role, password_hash: await auth.hashPassword(password) });
}

async function loginAs(username, role = 'read') {
  await makeUser(username, role);
  const browser = client();
  const result = await browser('POST', '/api/auth/login', { username, password: PASSWORD });
  assert.equal(result.status, 200);
  return browser;
}

async function turnLoginOn() {
  await AppSettings.set('login_enabled', true);
}

test('by default nothing changes: no login, everyone can read and change everything', async () => {
  const anonymous = client();
  const session = await anonymous('GET', '/api/auth/session');
  assert.deepEqual(session.json, { login_enabled: false, needs_setup: true, anonymous_access: 'admin', access: 'admin', user: null, oidc: { enabled: false, provider: null, linked_email: null } });
  assert.equal((await anonymous('POST', '/api/categories', { name: 'Open' })).status, 201);
  assert.equal((await anonymous('GET', '/api/backup')).status, 200);
  assert.equal((await anonymous('GET', '/api/settings')).json.login_enabled, false);
});

test('without login but with read-only access, visitors can look but not change anything', async () => {
  await AppSettings.set('anonymous_access', 'read');
  const anonymous = client();
  assert.equal((await anonymous('GET', '/api/auth/session')).json.access, 'read');
  assert.equal((await anonymous('GET', '/api/entries')).status, 200);
  const refused = await anonymous('POST', '/api/categories', { name: 'Nope' });
  assert.equal(refused.status, 403);
  assert.equal(refused.json.code, 'forbidden');
  assert.equal((await anonymous('GET', '/api/backup')).status, 403);
  assert.equal((await anonymous('GET', '/api/users')).status, 403);
  assert.equal((await anonymous('PUT', '/api/settings', { anonymous_access: 'write' })).status, 403);
});

test('without login but with write access, visitors change inventory but cannot reach settings, accounts or backups', async () => {
  await AppSettings.set('anonymous_access', 'write');
  const anonymous = client();
  assert.equal((await anonymous('GET', '/api/auth/session')).json.access, 'write');
  assert.equal((await anonymous('POST', '/api/categories', { name: 'Editable' })).status, 201);
  assert.equal((await anonymous('GET', '/api/entries')).status, 200);
  assert.equal((await anonymous('GET', '/api/backup')).status, 403);
  assert.equal((await anonymous('GET', '/api/users')).status, 403);
  assert.equal((await anonymous('PUT', '/api/settings', { anonymous_access: 'admin' })).status, 403);
  const admin = await loginAs('boss', 'admin');
  assert.equal((await admin('GET', '/api/backup')).status, 200, 'an administrator can still sign in for those');
});

test('an administrator can still sign in while login is off, to manage a read-only site', async () => {
  await AppSettings.set('anonymous_access', 'read');
  const admin = await loginAs('boss', 'admin');
  assert.equal((await admin('GET', '/api/auth/session')).json.access, 'admin');
  assert.equal((await admin('PUT', '/api/settings', { anonymous_access: 'write' })).status, 200);
});

test('with login off and visitors read-only, a write account can sign in and change inventory, but not manage anything', async () => {
  await AppSettings.set('anonymous_access', 'read');
  const visitor = client();
  assert.equal((await visitor('POST', '/api/categories', { name: 'Nope' })).status, 403);
  const writer = await loginAs('writer', 'write');
  assert.equal((await writer('GET', '/api/auth/session')).json.access, 'write');
  assert.equal((await writer('POST', '/api/categories', { name: 'Allowed' })).status, 201);
  assert.equal((await writer('GET', '/api/backup')).status, 403);
  assert.equal((await writer('GET', '/api/users')).status, 403);
  assert.equal((await visitor('POST', '/api/categories', { name: 'Still nope' })).status, 403, 'others stay read-only');
  const reader = await loginAs('reader', 'read');
  assert.equal((await reader('GET', '/api/auth/session')).json.access, 'read');
});

test('login cannot be turned on until an active administrator exists', async () => {
  const anonymous = client();
  const refused = await anonymous('PUT', '/api/settings', { login_enabled: true });
  assert.equal(refused.status, 409);
  await makeUser('writer', 'write');
  assert.equal((await anonymous('PUT', '/api/settings', { login_enabled: true })).status, 409, 'a writer is not enough');
  const disabled = await makeUser('sleeper', 'admin');
  await User.update(disabled.id, { disabled: true });
  assert.equal((await anonymous('PUT', '/api/settings', { login_enabled: true })).status, 409, 'a disabled admin is not enough');
  await makeUser('boss', 'admin');
  const ok = await anonymous('PUT', '/api/settings', { login_enabled: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.login_enabled, true);
});

test('settings reject unknown values', async () => {
  const anonymous = client();
  assert.equal((await anonymous('PUT', '/api/settings', { anonymous_access: 'superuser' })).status, 400);
  assert.equal((await anonymous('PUT', '/api/settings', { login_enabled: 'yes' })).status, 400);
  assert.equal((await anonymous('PUT', '/api/settings', { anonymous_access: 'read' })).json.anonymous_access, 'read');
});

test('with login on, requests without a session are refused but the sign-in routes and health stay open', async () => {
  await makeUser('boss', 'admin');
  await turnLoginOn();
  const anonymous = client();
  const refused = await anonymous('GET', '/api/entries');
  assert.equal(refused.status, 401);
  assert.equal(refused.json.code, 'login_required');
  assert.equal((await anonymous('GET', '/api/photos')).status, 401);
  assert.equal((await anonymous('POST', '/api/categories', { name: 'x' })).status, 401);
  const health = await anonymous('GET', '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.message, 'StowFinder API is running');
  const session = await anonymous('GET', '/api/auth/session');
  assert.deepEqual(session.json, { login_enabled: true, needs_setup: false, anonymous_access: 'admin', access: 'none', user: null, oidc: { enabled: false, provider: null, linked_email: null } });
});

test('signing in sets a long-lived, httpOnly, same-site cookie that keeps you signed in', async () => {
  await makeUser('boss', 'admin');
  await turnLoginOn();
  const browser = client();
  const login = await browser('POST', '/api/auth/login', { username: ' BOSS ', password: PASSWORD });
  assert.equal(login.status, 200);
  assert.deepEqual(Object.keys(login.json.user).sort(), ['display_name', 'id', 'role', 'username']);
  assert.equal(login.json.user.username, 'boss');
  assert.match(login.setCookie, /HttpOnly/);
  assert.match(login.setCookie, /SameSite=Lax/);
  assert.match(login.setCookie, /Max-Age=7776000/);
  assert.doesNotMatch(login.setCookie, /Secure/);
  assert.equal((await browser('GET', '/api/entries')).status, 200);
  assert.equal((await browser('GET', '/api/auth/session')).json.user.username, 'boss');
  // The database keeps only a hash of the token
  const stored = (await Session.find(auth.currentSessionHash({ headers: { cookie: browser.cookie() } })));
  assert.ok(stored);
  assert.ok(!browser.cookie().includes(stored.session_id));

  const secure = await client()('POST', '/api/auth/login', { username: 'boss', password: PASSWORD }, { 'x-forwarded-proto': 'https' });
  assert.match(secure.setCookie, /; Secure/);
});

test('wrong passwords, unknown users, disabled accounts and bad input all get the same answer', async () => {
  const user = await makeUser('boss', 'admin');
  const browser = client();
  for (const body of [
    { username: 'boss', password: 'wrong password!' },
    { username: 'nobody', password: PASSWORD },
    { username: 'boss' },
    { password: PASSWORD },
    { username: 'boss', password: { $ne: '' } }
  ]) {
    const result = await browser('POST', '/api/auth/login', body);
    assert.equal(result.status, 401);
    assert.equal(result.json.error, 'Wrong username or password.');
    assert.equal(result.setCookie, null);
  }
  await User.update(user.id, { disabled: true });
  assert.equal((await browser('POST', '/api/auth/login', { username: 'boss', password: PASSWORD })).status, 401);
});

test('too many failures lock the username for a while, and a good login clears the count', async () => {
  await makeUser('boss', 'admin');
  const browser = client();
  for (let i = 0; i < 7; i += 1) await browser('POST', '/api/auth/login', { username: 'boss', password: 'wrong password!' });
  assert.equal((await browser('POST', '/api/auth/login', { username: 'boss', password: PASSWORD })).status, 200);
  for (let i = 0; i < 8; i += 1) await browser('POST', '/api/auth/login', { username: 'boss', password: 'wrong password!' });
  const blocked = await browser('POST', '/api/auth/login', { username: 'boss', password: PASSWORD });
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  assert.equal(auth.loginBlockedFor('boss', Date.now() + 16 * 60 * 1000), 0, 'the lock ends after the window');
});

test('login and logout only accept JSON, so another site cannot post a form to them', async () => {
  const form = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'username=a&password=b' });
  assert.equal(form.status, 415);
});

test('signing out ends the session on the server', async () => {
  const browser = await loginAs('boss', 'admin');
  await turnLoginOn();
  const stolen = browser.cookie();
  assert.equal((await browser('POST', '/api/auth/logout', {})).status, 200);
  assert.equal(browser.cookie(), '');
  const replay = await fetch(`${base}/api/entries`, { headers: { cookie: stolen } });
  assert.equal(replay.status, 401);
});

test('access levels: read can only look, write can change data, only admins manage accounts, settings and backups', async () => {
  await makeUser('boss', 'admin');
  const reader = await loginAs('reader', 'read');
  const writer = await loginAs('writer', 'write');
  const admin = await loginAs('admin2', 'admin');
  await turnLoginOn();

  assert.equal((await reader('GET', '/api/entries')).status, 200);
  const readerWrite = await reader('POST', '/api/categories', { name: 'R' });
  assert.equal(readerWrite.status, 403);
  assert.equal(readerWrite.json.error, 'Your account is read-only.');
  assert.equal((await reader('GET', '/api/backup')).status, 403);

  assert.equal((await writer('POST', '/api/categories', { name: 'W' })).status, 201);
  assert.equal((await writer('GET', '/api/backup')).status, 403);
  assert.equal((await writer('GET', '/api/users')).status, 403);
  assert.equal((await writer('PUT', '/api/settings', { anonymous_access: 'read' })).status, 403);
  assert.equal((await writer('POST', '/api/backup/restore', undefined, { 'content-type': 'application/json' })).status, 403);

  assert.equal((await admin('GET', '/api/backup')).status, 200);
  assert.equal((await admin('GET', '/api/users')).status, 200);
  assert.equal((await admin('PUT', '/api/settings', { anonymous_access: 'read' })).status, 200);
});

test('a role change applies to a signed-in user straight away', async () => {
  const admin = await loginAs('boss', 'admin');
  const user = await makeUser('worker', 'write');
  const worker = client();
  await worker('POST', '/api/auth/login', { username: 'worker', password: PASSWORD });
  await turnLoginOn();
  assert.equal((await worker('POST', '/api/categories', { name: 'one' })).status, 201);
  assert.equal((await admin('PUT', `/api/users/${user.id}`, { role: 'read' })).status, 200);
  assert.equal((await worker('POST', '/api/categories', { name: 'two' })).status, 403);
});

test('administrators create accounts with validation', async () => {
  const admin = await loginAs('boss', 'admin');
  const created = await admin('POST', '/api/users', { username: 'Alice', password: PASSWORD, role: 'write' });
  assert.equal(created.status, 201);
  assert.equal(created.json.username, 'alice');
  assert.equal(created.json.role, 'write');
  assert.equal(created.json.disabled, false);
  assert.equal('password_hash' in created.json, false);
  assert.equal((await admin('POST', '/api/users', { username: 'alice', password: PASSWORD, role: 'read' })).status, 409);
  assert.equal((await admin('POST', '/api/users', { username: 'bad name!', password: PASSWORD, role: 'read' })).status, 400);
  assert.equal((await admin('POST', '/api/users', { username: 'bob', password: 'short', role: 'read' })).status, 400);
  assert.equal((await admin('POST', '/api/users', { username: 'bob', password: 'x'.repeat(201), role: 'read' })).status, 400);
  assert.equal((await admin('POST', '/api/users', { username: 'bob', password: PASSWORD, role: 'owner' })).status, 400);
  const list = await admin('GET', '/api/users');
  assert.deepEqual(list.json.map((user) => user.username), ['alice', 'boss']);
  assert.equal(JSON.stringify(list.json).includes('hash'), false);
  assert.equal((await client()('POST', '/api/auth/login', { username: 'alice', password: PASSWORD })).status, 200);
});

test('resetting a password or switching an account off signs it out everywhere', async () => {
  const admin = await loginAs('boss', 'admin');
  const user = await makeUser('worker', 'write');
  const phone = client();
  await phone('POST', '/api/auth/login', { username: 'worker', password: PASSWORD });
  await turnLoginOn();
  assert.equal((await phone('GET', '/api/entries')).status, 200);

  assert.equal((await admin('PUT', `/api/users/${user.id}`, { password: 'a brand new password' })).status, 200);
  assert.equal((await phone('GET', '/api/entries')).status, 401);
  assert.equal((await client()('POST', '/api/auth/login', { username: 'worker', password: PASSWORD })).status, 401);
  const again = client();
  assert.equal((await again('POST', '/api/auth/login', { username: 'worker', password: 'a brand new password' })).status, 200);

  assert.equal((await admin('PUT', `/api/users/${user.id}`, { disabled: true })).json.disabled, true);
  assert.equal((await again('GET', '/api/entries')).status, 401);
  assert.equal((await admin('PUT', `/api/users/${user.id}`, { password: 'short' })).status, 400);
  assert.equal((await admin('PUT', `/api/users/${user.id}`, { role: 'nope' })).status, 400);
  assert.equal((await admin('PUT', '/api/users/00000000-0000-0000-0000-000000000000', { role: 'read' })).status, 404);
});

test('with login on, the last active administrator cannot be removed, demoted or disabled', async () => {
  const admin = await loginAs('boss', 'admin');
  const me = (await admin('GET', '/api/auth/session')).json.user;
  await turnLoginOn();
  for (const change of [{ role: 'write' }, { disabled: true }]) {
    const refused = await admin('PUT', `/api/users/${me.id}`, change);
    assert.equal(refused.status, 409);
  }
  assert.equal((await admin('DELETE', `/api/users/${me.id}`)).status, 409);

  const second = await makeUser('second', 'admin');
  assert.equal((await admin('PUT', `/api/users/${second.id}`, { role: 'read' })).status, 200);
  assert.equal((await admin('PUT', `/api/users/${me.id}`, { password: 'another good password' })).status, 200);
});

test('while login is off, accounts can be freely reshaped', async () => {
  const admin = await loginAs('boss', 'admin');
  const me = (await admin('GET', '/api/auth/session')).json.user;
  assert.equal((await admin('PUT', `/api/users/${me.id}`, { role: 'read' })).status, 200);
  assert.equal((await client()('DELETE', `/api/users/${me.id}`)).status, 200);
  assert.equal((await client()('DELETE', `/api/users/${me.id}`)).status, 200, 'deleting twice is harmless');
  assert.equal(await User.getById(me.id), null);
});

test('people change their own password, which signs out their other devices', async () => {
  const laptop = await loginAs('worker', 'write');
  const phone = client();
  await phone('POST', '/api/auth/login', { username: 'worker', password: PASSWORD });
  await turnLoginOn();
  assert.equal((await laptop('POST', '/api/auth/password', { current_password: 'wrong wrong wrong', new_password: 'a brand new password' })).status, 400);
  assert.equal((await laptop('POST', '/api/auth/password', { current_password: PASSWORD, new_password: 'short' })).status, 400);
  assert.equal((await laptop('POST', '/api/auth/password', { current_password: PASSWORD, new_password: 'a brand new password' })).status, 200);
  assert.equal((await laptop('GET', '/api/entries')).status, 200, 'this device stays signed in');
  assert.equal((await phone('GET', '/api/entries')).status, 401, 'the other one does not');
  assert.equal((await client()('POST', '/api/auth/password', { current_password: PASSWORD, new_password: 'a brand new password' })).status, 401);
});

test('sessions expire, slide forward, and are cleaned up', async () => {
  const browser = await loginAs('worker', 'write');
  await turnLoginOn();
  const hash = auth.currentSessionHash({ headers: { cookie: browser.cookie() } });

  await Session.extend(hash, Date.now() - 1000);
  assert.equal((await browser('GET', '/api/entries')).status, 401, 'expired');
  assert.equal(await Session.find(hash), null, 'and removed');

  const fresh = await loginAs('other', 'write');
  const freshHash = auth.currentSessionHash({ headers: { cookie: fresh.cookie() } });
  const almost = Date.now() + 5 * 24 * 60 * 60 * 1000;
  await Session.extend(freshHash, almost);
  assert.equal((await fresh('GET', '/api/entries')).status, 200);
  assert.ok((await Session.find(freshHash)).expires_at > almost + 80 * 24 * 60 * 60 * 1000, 'using the app pushes the expiry out again');

  const unchanged = (await Session.find(freshHash)).expires_at;
  await fresh('GET', '/api/entries');
  assert.equal((await Session.find(freshHash)).expires_at, unchanged, 'but not on every request');

  await Session.extend(freshHash, Date.now() - 1);
  await Session.deleteExpired();
  assert.equal(await Session.find(freshHash), null);
});

test('garbage cookies are just anonymous', async () => {
  await makeUser('boss', 'admin');
  await turnLoginOn();
  const response = await fetch(`${base}/api/entries`, { headers: { cookie: `${auth.COOKIE_NAME}=nonsense; other=1` } });
  assert.equal(response.status, 401);
  assert.equal(auth.readCookie({ headers: {} }), null);
  assert.equal(auth.readCookie({ headers: { cookie: 'a=b; inventory_session=xyz' } }), 'xyz');
});

test('the audit trail names the signed-in person and never records passwords', async () => {
  const admin = await loginAs('boss', 'admin');
  audits.length = 0;
  await admin('POST', '/api/categories', { name: 'Audited by name' });
  const entry = audits.find((line) => line.action === 'category.create');
  assert.equal(entry.actor.type, 'user');
  assert.equal(entry.actor.username, 'boss');
  assert.equal(entry.actor.role, 'admin');

  audits.length = 0;
  await client()('POST', '/api/auth/login', { username: 'boss', password: 'wrong password!' });
  await admin('POST', '/api/users', { username: 'newbie', password: PASSWORD, role: 'read' });
  await admin('PUT', '/api/settings', { anonymous_access: 'read' });
  const created = (await admin('GET', '/api/users')).json.find((user) => user.username === 'newbie');
  await admin('PUT', `/api/users/${created.id}`, { password: 'another good password' });
  await admin('POST', '/api/auth/logout', {});
  const actions = audits.map((line) => `${line.action}:${line.outcome}`);
  assert.deepEqual(actions, ['auth.login:failure', 'user.create:success', 'settings.update:success', 'user.update:success', 'auth.logout:success']);
  assert.deepEqual(audits[0].actor.type, 'anonymous');
  assert.equal(audits[0].details.username, 'boss');
  assert.deepEqual(audits[3].details.changed_fields, ['password']);
  const everything = JSON.stringify(audits);
  for (const secret of [PASSWORD, 'wrong password!', 'another good password']) assert.equal(everything.includes(secret), false);
});

test('password hashing is salted, verifiable and tolerant of junk', async () => {
  const a = await auth.hashPassword('same password');
  const b = await auth.hashPassword('same password');
  assert.notEqual(a, b);
  assert.equal(await auth.verifyPassword('same password', a), true);
  assert.equal(await auth.verifyPassword('other password', a), false);
  assert.equal(await auth.verifyPassword('same password', null), false);
  assert.equal(await auth.verifyPassword('same password', 'plain-text'), false);
  assert.match(auth.validatePassword('x'), /at least/);
  assert.equal(auth.validatePassword('long enough password'), null);
  assert.equal(auth.requiredLevel('GET', '/api/entries'), 'read');
  assert.equal(auth.requiredLevel('HEAD', '/api/photos/1/image'), 'read');
  assert.equal(auth.requiredLevel('DELETE', '/api/entries/1'), 'write');
  assert.equal(auth.requiredLevel('GET', '/api/backup'), 'admin');
  assert.equal(auth.requiredLevel('GET', '/api/settings'), 'admin');
});

test('accounts and sessions are not part of the backup, so a restore cannot overwrite them', async () => {
  const admin = await loginAs('boss', 'admin');
  const backup = await admin('GET', '/api/backup');
  assert.equal(Object.keys(backup.json.tables).some((table) => ['users', 'sessions', 'app_settings'].includes(table)), false);
});

// ---- first run: offer to create the first administrator ---------------------------------------------------------
test('first run: the session says setup is needed, and the first administrator can be created', async () => {
  const browser = client();
  assert.equal((await browser('GET', '/api/auth/session')).json.needs_setup, true);

  const created = await browser('POST', '/api/auth/setup', { username: ' Owner ', password: PASSWORD });
  assert.equal(created.status, 201);
  assert.deepEqual(created.json.user, { id: created.json.user.id, username: 'owner', display_name: '', role: 'admin' });
  assert.ok(created.setCookie.startsWith(auth.COOKIE_NAME));

  const session = (await browser('GET', '/api/auth/session')).json;
  assert.equal(session.needs_setup, false);
  assert.equal(session.login_enabled, true);
  assert.equal(session.user.username, 'owner');
  assert.equal((await User.getByUsername('owner')).role, 'admin');
});

test('first run: setup closes once an account exists, and never helps visitors without admin rights', async () => {
  await makeUser('someone', 'read');
  const browser = client();
  assert.equal((await browser('GET', '/api/auth/session')).json.needs_setup, false);
  const again = await browser('POST', '/api/auth/setup', { username: 'intruder', password: PASSWORD });
  assert.equal(again.status, 409);
  assert.ok(!(await User.getByUsername('intruder')));

  await User.delete((await User.getByUsername('someone')).id);
  await AppSettings.set('anonymous_access', 'read');
  assert.equal((await browser('GET', '/api/auth/session')).json.needs_setup, false);
  assert.equal((await browser('POST', '/api/auth/setup', { username: 'intruder', password: PASSWORD })).status, 409);
});

test('first run: setup checks the username and password, and needs a JSON body', async () => {
  const browser = client();
  assert.equal((await browser('POST', '/api/auth/setup', { username: 'bad name!', password: PASSWORD })).status, 400);
  assert.equal((await browser('POST', '/api/auth/setup', { username: 'owner', password: 'short' })).status, 400);
  assert.equal((await browser('POST', '/api/auth/setup', undefined)).status, 415);
  assert.equal(await User.count(), 0);
});

test('you can set the name shown for your account, and it comes back with the session', async () => {
  const browser = await loginAs('boss', 'admin');
  assert.equal((await browser('GET', '/api/auth/session')).json.user.display_name, '');
  const saved = await browser('PUT', '/api/auth/profile', { display_name: '  Vassilis  ' });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.user.display_name, 'Vassilis');
  assert.equal((await browser('GET', '/api/auth/session')).json.user.display_name, 'Vassilis');
  assert.ok(audits.some((line) => line.action === 'auth.profile_change'));

  // An empty name clears it; one that is too long is refused
  assert.equal((await browser('PUT', '/api/auth/profile', { display_name: '' })).json.user.display_name, '');
  const long = await browser('PUT', '/api/auth/profile', { display_name: 'x'.repeat(101) });
  assert.equal(long.status, 400);
});

test('changing the display name needs a signed-in account', async () => {
  const anonymous = client();
  assert.equal((await anonymous('PUT', '/api/auth/profile', { display_name: 'Nobody' })).status, 401);
});
