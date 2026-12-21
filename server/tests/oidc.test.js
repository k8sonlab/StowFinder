import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';

const directory = await mkdtemp(path.join(os.tmpdir(), 'inventory-oidc-'));
if (!process.env.DB_TYPE) process.env.DB_TYPE = 'sqlite';
process.env.DB_FILE = path.join(directory, 'inventory.db');

const { initializeDatabase, closeDatabase, exec } = await import('../db.js');
const { runMigrations } = await import('../migrations/run.js');
const { createApp } = await import('../app.js');
const { setAuditSink } = await import('../utils/audit.js');
const { AppSettings, Identity, User } = await import('../models/auth.js');
const auth = await import('../utils/auth.js');
const oidc = await import('../utils/oidc.js');

const PASSWORD = 'correct horse battery';
const CLIENT_ID = 'inventory-client';
const CLIENT_SECRET = 'a-client-secret-from-google';

// ---- a tiny stand-in for Google: discovery, keys, and a token endpoint that checks PKCE and the client secret ----
const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };
const codes = new Map();
let provider;
let issuer;
let tokenOverrides = {};

async function startProvider() {
  provider = http.createServer(async (req, res) => {
    const url = new URL(req.url, issuer);
    const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (url.pathname === '/.well-known/openid-configuration') {
      return send(200, {
        issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`,
        response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'],
        token_endpoint_auth_methods_supported: ['client_secret_post']
      });
    }
    if (url.pathname === '/jwks') return send(200, { keys: [jwk] });
    if (url.pathname === '/token') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const form = new URLSearchParams(raw);
      const entry = codes.get(form.get('code'));
      const challenge = crypto.createHash('sha256').update(form.get('code_verifier') || '').digest('base64url');
      if (!entry || form.get('client_secret') !== CLIENT_SECRET || challenge !== entry.challenge || form.get('redirect_uri') !== entry.redirect) {
        return send(400, { error: 'invalid_grant' });
      }
      codes.delete(form.get('code')); // a code works once
      const idToken = await new SignJWT({ email: entry.email, nonce: tokenOverrides.nonce ?? entry.nonce })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
        .setIssuer(issuer).setAudience(CLIENT_ID).setSubject(entry.sub).setIssuedAt().setExpirationTime('5m')
        .sign(privateKey);
      return send(200, { access_token: 'unused', token_type: 'Bearer', id_token: idToken });
    }
    send(404, {});
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  issuer = `http://127.0.0.1:${provider.address().port}`;
}

// What the person does at Google: approve, and be sent back with a one-time code
function approve(authorizeUrl, { sub, email }) {
  const url = new URL(authorizeUrl);
  const code = crypto.randomUUID();
  codes.set(code, { sub, email, nonce: url.searchParams.get('nonce'), challenge: url.searchParams.get('code_challenge'), redirect: url.searchParams.get('redirect_uri') });
  return { code, state: url.searchParams.get('state') };
}

let server;
let base;
let audits;

before(async () => {
  await startProvider();
  await initializeDatabase();
  await runMigrations();
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  setAuditSink(null);
  for (const name of ['OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'OIDC_ISSUER', 'PUBLIC_URL']) delete process.env[name];
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  await new Promise((resolve) => { provider.close(resolve); provider.closeAllConnections(); });
  await closeDatabase();
  await rm(directory, { recursive: true });
});

beforeEach(async () => {
  audits = [];
  setAuditSink((line) => audits.push(JSON.parse(line)));
  await exec('DELETE FROM user_identities');
  await exec('DELETE FROM sessions');
  await exec('DELETE FROM users');
  await exec('DELETE FROM app_settings');
  codes.clear();
  tokenOverrides = {};
  Object.assign(process.env, { OIDC_CLIENT_ID: CLIENT_ID, OIDC_CLIENT_SECRET: CLIENT_SECRET, OIDC_ISSUER: issuer, PUBLIC_URL: base });
  oidc.resetProviderCache();
  auth.resetLoginThrottle();
});

// A tiny browser that keeps cookies and does not follow redirects, so the tests can see each step
function browser() {
  const jar = new Map();
  const remember = (response) => {
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const [name, ...rest] = pair.split('=');
      if (/Max-Age=0/.test(line) || rest.join('=') === '') jar.delete(name); else jar.set(name, rest.join('='));
    }
  };
  const call = async (method, url, body, headers = {}) => {
    const response = await fetch(url.startsWith('http') ? url : base + url, {
      method, redirect: 'manual',
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    remember(response);
    const text = await response.text();
    return { status: response.status, location: response.headers.get('location'), json: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : null, headers: response.headers };
  };
  return Object.assign(call, { jar });
}

async function makeUser(username, role, disabled = false) {
  const user = await User.create({ username, role, password_hash: await auth.hashPassword(PASSWORD) });
  if (disabled) await User.update(user.id, { disabled: true });
  return user;
}

async function signedIn(username, role = 'write') {
  await makeUser(username, role);
  const person = browser();
  assert.equal((await person('POST', '/api/auth/login', { username, password: PASSWORD })).status, 200);
  return person;
}

// The whole round trip through the provider; returns the last response (the callback)
async function viaGoogle(person, mode, identity, { query = '' } = {}) {
  const start = await person('GET', `/api/auth/oidc/start?mode=${mode}`);
  assert.equal(start.status, 302);
  assert.ok(start.location.startsWith(`${issuer}/authorize`), start.location);
  const { code, state } = approve(start.location, identity);
  return await person('GET', `/api/auth/oidc/callback?code=${code}&state=${state}${query}`);
}

const ANN = { sub: 'google-sub-ann', email: 'ann@gmail.com' };

test('without configuration the buttons stay hidden and the routes say so', async () => {
  delete process.env.OIDC_CLIENT_SECRET;
  const person = browser();
  assert.deepEqual((await person('GET', '/api/auth/session')).json.oidc, { enabled: false, provider: null, linked_email: null });
  const start = await person('GET', '/api/auth/oidc/start?mode=login');
  assert.equal(start.location, '/#/login?error=google_off');
  const callback = await person('GET', '/api/auth/oidc/callback?code=x&state=y');
  assert.equal(callback.location, '/#/login?error=google_off');
});

test('the app learns that Google sign-in is available', async () => {
  const person = browser();
  const { oidc: info } = (await person('GET', '/api/auth/session')).json;
  assert.deepEqual(info, { enabled: true, provider: 'single sign-on', linked_email: null });
  process.env.OIDC_ISSUER = 'https://accounts.google.com';
  assert.equal((await person('GET', '/api/auth/session')).json.oidc.provider, 'Google');
});

test('a signed-in user links a Google account, then signs in with it', async () => {
  const ann = await signedIn('ann');
  const linked = await viaGoogle(ann, 'link', ANN);
  assert.equal(linked.status, 302);
  assert.equal(linked.location, '/#/account?oidc=linked');
  assert.equal((await ann('GET', '/api/auth/session')).json.oidc.linked_email, 'ann@gmail.com');
  assert.ok(await Identity.find(issuer, ANN.sub));

  await AppSettings.set('login_enabled', true);
  await makeUser('boss', 'admin');
  const phone = browser();
  assert.equal((await phone('GET', '/api/entries')).status, 401);
  const login = await viaGoogle(phone, 'login', ANN);
  assert.equal(login.location, '/#/items');
  const session = (await phone('GET', '/api/auth/session')).json;
  assert.equal(session.user.username, 'ann');
  assert.equal(session.access, 'write');
  assert.equal((await phone('GET', '/api/entries')).status, 200);

  assert.ok(audits.some((line) => line.action === 'auth.oidc_link' && line.actor.username === 'ann' && line.details.email === 'ann@gmail.com'));
  assert.ok(audits.some((line) => line.action === 'auth.oidc_login' && line.actor.username === 'ann'));
});

test('the session cookie from Google sign-in is the same long-lived kind', async () => {
  const ann = await signedIn('ann');
  await viaGoogle(ann, 'link', ANN);
  const phone = browser();
  const start = await phone('GET', '/api/auth/oidc/start?mode=login', undefined, { 'x-forwarded-proto': 'https' });
  const { code, state } = approve(start.location, ANN);
  const callback = await fetch(`${base}/api/auth/oidc/callback?code=${code}&state=${state}`, {
    redirect: 'manual', headers: { cookie: [...phone.jar].map(([k, v]) => `${k}=${v}`).join('; '), 'x-forwarded-proto': 'https' }
  });
  const cookies = callback.headers.getSetCookie();
  const session = cookies.find((line) => line.startsWith(`${auth.COOKIE_NAME}=`));
  assert.match(session, /HttpOnly/);
  assert.match(session, /Max-Age=7776000/);
  assert.match(session, /; Secure/);
  assert.ok(cookies.some((line) => line.startsWith(`${oidc.STATE_COOKIE}=;`)), 'the one-time cookie is cleared');
});

test('a Google account nobody linked cannot sign in, and nothing is created', async () => {
  await AppSettings.set('login_enabled', true);
  await makeUser('boss', 'admin');
  const stranger = browser();
  const result = await viaGoogle(stranger, 'login', { sub: 'who', email: 'stranger@gmail.com' });
  assert.equal(result.location, '/#/login?error=google_not_linked');
  assert.equal((await stranger('GET', '/api/entries')).status, 401);
  assert.equal((await User.getAll()).length, 1);
  const entry = audits.find((line) => line.action === 'auth.oidc_login');
  assert.equal(entry.outcome, 'failure');
  assert.equal(entry.details.email, 'stranger@gmail.com');
});

test('a disabled account cannot sign in through Google either', async () => {
  const ann = await signedIn('ann');
  await viaGoogle(ann, 'link', ANN);
  const user = await User.getByUsername('ann');
  await User.update(user.id, { disabled: true });
  const result = await viaGoogle(browser(), 'login', ANN);
  assert.equal(result.location, '/#/login?error=account_disabled');
});

test('linking needs a signed-in user, and a Google account can belong to only one account', async () => {
  const nobody = browser();
  assert.equal((await nobody('GET', '/api/auth/oidc/start?mode=link')).location, '/#/login?error=login_first');

  const ann = await signedIn('ann');
  await viaGoogle(ann, 'link', ANN);
  const bob = await signedIn('bob');
  const taken = await viaGoogle(bob, 'link', ANN);
  assert.equal(taken.location, '/#/account?oidc_error=google_taken');
  assert.equal(await Identity.forUser((await User.getByUsername('bob')).id, issuer), null);

  // Linking a different Google account replaces the earlier link
  await viaGoogle(ann, 'link', { sub: 'google-sub-ann-2', email: 'ann.work@example.com' });
  assert.equal((await ann('GET', '/api/auth/session')).json.oidc.linked_email, 'ann.work@example.com');
  assert.equal(await Identity.find(issuer, ANN.sub), null);
});

test('the link only completes in the session that started it', async () => {
  const ann = await signedIn('ann');
  const start = await ann('GET', '/api/auth/oidc/start?mode=link');
  const { code, state } = approve(start.location, ANN);
  await ann('POST', '/api/auth/logout', {});
  const result = await ann('GET', `/api/auth/oidc/callback?code=${code}&state=${state}`);
  assert.equal(result.location, '/#/account?oidc_error=login_first');
  assert.equal(await Identity.find(issuer, ANN.sub), null);
});

test('forged, missing, expired or mismatched sign-in attempts are refused', async () => {
  const ann = await signedIn('ann');
  await viaGoogle(ann, 'link', ANN);

  const noCookie = browser();
  const start = await noCookie('GET', '/api/auth/oidc/start?mode=login');
  const { code, state } = approve(start.location, ANN);
  const stranger = browser(); // someone else's browser has no cookie from the start of the flow
  assert.equal((await stranger('GET', `/api/auth/oidc/callback?code=${code}&state=${state}`)).location, '/#/login?error=expired');

  assert.equal((await noCookie('GET', `/api/auth/oidc/callback?code=${code}&state=wrong-state`)).location, '/#/login?error=google_failed');

  const forged = browser();
  forged.jar.set(oidc.STATE_COOKIE, oidc.packState({ state, nonce: 'n', verifier: 'v', mode: 'login' }).replace(/.$/, 'x'));
  assert.equal((await forged('GET', `/api/auth/oidc/callback?code=${code}&state=${state}`)).location, '/#/login?error=expired');

  assert.equal(oidc.unpackState(oidc.packState({ a: 1 }))?.a, 1);
  assert.equal(oidc.unpackState('not.valid'), null);
  assert.equal(oidc.unpackState(''), null);
  const stale = oidc.packState({ a: 1 });
  const realNow = Date.now;
  Date.now = () => realNow() + 11 * 60 * 1000;
  try { assert.equal(oidc.unpackState(stale), null, 'expires after ten minutes'); } finally { Date.now = realNow; }
});

test('a code works once, and a token for another nonce is rejected', async () => {
  const ann = await signedIn('ann');
  await viaGoogle(ann, 'link', ANN);

  const person = browser();
  const start = await person('GET', '/api/auth/oidc/start?mode=login');
  const { code, state } = approve(start.location, ANN);
  const cookie = person.jar.get(oidc.STATE_COOKIE);
  assert.equal((await person('GET', `/api/auth/oidc/callback?code=${code}&state=${state}`)).location, '/#/items');
  const replay = browser();
  replay.jar.set(oidc.STATE_COOKIE, cookie);
  assert.equal((await replay('GET', `/api/auth/oidc/callback?code=${code}&state=${state}`)).location, '/#/login?error=google_failed', 'the code was used up');
  assert.equal((await replay('GET', '/api/entries')).status, 200, 'an open site still lets visitors look');

  const swapped = browser();
  const second = await swapped('GET', '/api/auth/oidc/start?mode=login');
  const approved = approve(second.location, ANN);
  tokenOverrides = { nonce: 'someone-elses-nonce' };
  assert.equal((await swapped('GET', `/api/auth/oidc/callback?code=${approved.code}&state=${approved.state}`)).location, '/#/login?error=google_failed');
  const session = (await swapped('GET', '/api/auth/session')).json;
  assert.equal(session.user, null);
});

test('cancelling at Google, or Google being unreachable, ends back on the sign-in page', async () => {
  const person = browser();
  await person('GET', '/api/auth/oidc/start?mode=login');
  const cancelled = await person('GET', '/api/auth/oidc/callback?error=access_denied&state=x');
  assert.equal(cancelled.location, '/#/login?error=google_failed');

  process.env.OIDC_ISSUER = 'http://127.0.0.1:1';
  oidc.resetProviderCache();
  const quiet = console.error;
  console.error = () => {};
  try {
    const start = await person('GET', '/api/auth/oidc/start?mode=login');
    assert.equal(start.location, '/#/login?error=google_failed');
    const link = await (await signedIn('ann'))('GET', '/api/auth/oidc/start?mode=link');
    assert.equal(link.location, '/#/account?oidc_error=google_failed');
  } finally {
    console.error = quiet;
  }
});

test('people unlink themselves, and administrators can unlink anyone', async () => {
  const ann = await signedIn('ann');
  await viaGoogle(ann, 'link', ANN);
  assert.equal((await ann('DELETE', '/api/auth/oidc/link')).status, 200);
  assert.equal((await ann('GET', '/api/auth/session')).json.oidc.linked_email, null);
  assert.equal((await viaGoogle(browser(), 'login', ANN)).location, '/#/login?error=google_not_linked');
  assert.equal((await browser()('DELETE', '/api/auth/oidc/link')).status, 401);

  await viaGoogle(ann, 'link', ANN);
  const admin = await signedIn('boss', 'admin');
  await AppSettings.set('login_enabled', true); // while the site is open to everyone, everybody counts as an administrator
  const list = (await admin('GET', '/api/users')).json;
  const annRow = list.find((user) => user.username === 'ann');
  assert.equal(annRow.google_email, 'ann@gmail.com');
  assert.equal(list.find((user) => user.username === 'boss').google_email, null);
  assert.equal((await ann('DELETE', `/api/users/${annRow.id}/identity`)).status, 403, 'only administrators');
  assert.equal((await admin('DELETE', `/api/users/${annRow.id}/identity`)).status, 200);
  assert.equal(await Identity.find(issuer, ANN.sub), null);
  const actions = audits.map((line) => line.action);
  assert.ok(actions.includes('auth.oidc_unlink'));
  assert.ok(actions.includes('user.unlink_google'));
});

test('deleting an account removes its Google link', async () => {
  const ann = await signedIn('ann');
  await viaGoogle(ann, 'link', ANN);
  const user = await User.getByUsername('ann');
  await User.delete(user.id);
  assert.equal(await Identity.find(issuer, ANN.sub), null);
});

test('the return address comes from PUBLIC_URL, or else from what the gateway says', () => {
  assert.equal(oidc.redirectUri({ headers: {} }), `${base}/api/auth/oidc/callback`);
  delete process.env.PUBLIC_URL;
  assert.equal(oidc.redirectUri({ headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'inv.example.com, other', host: 'internal' } }), 'https://inv.example.com/api/auth/oidc/callback');
  assert.equal(oidc.redirectUri({ protocol: 'http', headers: { host: 'localhost:3000' } }), 'http://localhost:3000/api/auth/oidc/callback');
  process.env.PUBLIC_URL = 'https://inv.example.com/';
  assert.equal(oidc.oidcSettings().publicUrl, 'https://inv.example.com');
  assert.equal(oidc.oidcSettings({}).issuer, 'https://accounts.google.com');
  assert.equal(oidc.oidcSettings({}).enabled, false);
});
