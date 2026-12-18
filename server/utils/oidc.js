import crypto from 'node:crypto';
import * as client from 'openid-client';

// Sign in with Google (or any OpenID Connect provider). Configured with environment variables so the secret
// never lands in the database:
//   OIDC_CLIENT_ID, OIDC_CLIENT_SECRET   from the provider (Google Cloud console -> OAuth client)
//   OIDC_ISSUER                          defaults to Google: https://accounts.google.com
//   PUBLIC_URL                           where users reach the app, e.g. https://inventory.example.com
export const STATE_COOKIE = 'inventory_oidc';
export const CALLBACK_PATH = '/api/auth/oidc/callback';
const STATE_SECONDS = 600;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export function oidcSettings(env = process.env) {
  const clientId = env.OIDC_CLIENT_ID?.trim();
  const clientSecret = env.OIDC_CLIENT_SECRET?.trim();
  return {
    enabled: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    issuer: (env.OIDC_ISSUER?.trim() || 'https://accounts.google.com').replace(/\/$/, ''),
    publicUrl: env.PUBLIC_URL?.trim().replace(/\/$/, '') || null
  };
}

export const oidcEnabled = () => oidcSettings().enabled;
export const providerName = () => (oidcSettings().issuer.includes('accounts.google.com') ? 'Google' : 'single sign-on');

// Where the provider sends people back to. PUBLIC_URL is the reliable choice; the request's own address is a fallback
export function redirectUri(req) {
  const { publicUrl } = oidcSettings();
  const first = (value) => String(value || '').split(',')[0].trim();
  const base = publicUrl || `${first(req.headers['x-forwarded-proto']) || req.protocol}://${first(req.headers['x-forwarded-host']) || req.headers.host}`;
  return base + CALLBACK_PATH;
}

let cached = null;
export async function providerConfig() {
  const settings = oidcSettings();
  const key = `${settings.issuer}|${settings.clientId}|${settings.clientSecret}`;
  if (!cached || cached.key !== key) {
    const options = LOOPBACK.has(new URL(settings.issuer).hostname) ? { execute: [client.allowInsecureRequests] } : undefined;
    cached = { key, config: await client.discovery(new URL(settings.issuer), settings.clientId, settings.clientSecret, undefined, options) };
  }
  return cached.config;
}
export const resetProviderCache = () => { cached = null; };

// ---- the small cookie that remembers one sign-in attempt (state, nonce, PKCE verifier) --------------------------
// It is signed with the client secret, so every replica can read it, and nobody can forge or alter it.
const sign = (payload) => crypto.createHmac('sha256', oidcSettings().clientSecret || '').update(payload).digest('base64url');

export function packState(data) {
  const payload = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + STATE_SECONDS * 1000 })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function unpackState(value) {
  const [payload, signature] = String(value || '').split('.');
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

export const stateCookie = (value, secure, maxAge = STATE_SECONDS) =>
  `${STATE_COOKIE}=${value}; Max-Age=${maxAge}; Path=/api/auth/oidc; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;

// ---- the two halves of the authorization code flow --------------------------------------------------------------
export async function beginAuthorization(req, { mode, userId = null }) {
  const config = await providerConfig();
  const verifier = client.randomPKCECodeVerifier();
  const state = client.randomState();
  const nonce = client.randomNonce();
  const url = client.buildAuthorizationUrl(config, {
    redirect_uri: redirectUri(req),
    scope: 'openid email',
    code_challenge: await client.calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
    state,
    nonce,
    prompt: 'select_account'
  });
  return { url: url.href, cookie: packState({ state, nonce, verifier, mode, userId }) };
}

// Returns { subject, email, issuer } of the person the provider vouches for
export async function finishAuthorization(req, saved) {
  const config = await providerConfig();
  const current = new URL(redirectUri(req) + req.originalUrl.slice(req.originalUrl.indexOf('?')));
  const tokens = await client.authorizationCodeGrant(config, current, {
    pkceCodeVerifier: saved.verifier,
    expectedState: saved.state,
    expectedNonce: saved.nonce
  });
  const claims = tokens.claims();
  return { issuer: oidcSettings().issuer, subject: claims.sub, email: typeof claims.email === 'string' ? claims.email.slice(0, 320) : null };
}
