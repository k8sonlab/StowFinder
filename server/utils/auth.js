import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { AppSettings, Session } from '../models/auth.js';

const scrypt = promisify(crypto.scrypt);

// ---- access levels --------------------------------------------------------------------------------------------
export const LEVELS = { none: 0, read: 1, write: 2, admin: 3 };
export const ANONYMOUS_LEVELS = ['read', 'write', 'admin'];
const levelName = (value) => Object.keys(LEVELS).find((name) => LEVELS[name] === value);

// ---- passwords ------------------------------------------------------------------------------------------------
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;
export const USERNAME_PATTERN = /^[a-z0-9._@-]{1,64}$/;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

const DUMMY_HASH = await hashPassword('not-a-real-password');

// Always does the same work, so a wrong username takes as long as a wrong password
export async function verifyPassword(password, stored) {
  const [scheme, salt, hash] = String(stored || DUMMY_HASH).split('$');
  const reference = Buffer.from(hash || '', 'base64');
  const candidate = await scrypt(String(password), Buffer.from(salt || '', 'base64'), reference.length || 64);
  const matches = reference.length > 0 && candidate.length === reference.length && crypto.timingSafeEqual(candidate, reference);
  return scheme === 'scrypt' && Boolean(stored) && matches;
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN) return `The password must be at least ${PASSWORD_MIN} characters.`;
  if (password.length > PASSWORD_MAX) return `The password must be at most ${PASSWORD_MAX} characters.`;
  return null;
}

// ---- sessions (cookie holds a random token; only its hash is stored) ------------------------------------------
export const COOKIE_NAME = 'inventory_session';
export const SESSION_DAYS = 90;
const DAY = 24 * 60 * 60 * 1000;
export const SESSION_MS = SESSION_DAYS * DAY;

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

export function readCookie(req, name = COOKIE_NAME) {
  for (const part of String(req.headers?.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}

export const isSecureRequest = (req) => req.secure || String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';

function cookieHeader(req, value, maxAgeSeconds) {
  return `${COOKIE_NAME}=${value}; Max-Age=${maxAgeSeconds}; Path=/; HttpOnly; SameSite=Lax${isSecureRequest(req) ? '; Secure' : ''}`;
}

export async function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await Session.create({ idHash: hashToken(token), userId, expiresAt: Date.now() + SESSION_MS, userAgent: String(req.headers?.['user-agent'] || '').slice(0, 200) });
  res.append('Set-Cookie', cookieHeader(req, token, SESSION_DAYS * 24 * 3600));
}

export async function endSession(req, res) {
  const token = readCookie(req);
  if (token) await Session.delete(hashToken(token));
  res.append('Set-Cookie', cookieHeader(req, '', 0));
}

export const currentSessionHash = (req) => (readCookie(req) ? hashToken(readCookie(req)) : '');

// ---- who is asking, and what may they do ----------------------------------------------------------------------
// Sets req.user, req.access ('none' | 'read' | 'write' | 'admin') and req.settings.
//  - A valid session gives the account's own level.
//  - With login switched off, anonymous visitors get the configured level (read, write or admin); an account that is
//    signed in gets its own level when that is higher.
export async function authenticate(req, res, next) {
  try {
    req.settings = await AppSettings.getAll();
    req.user = null;
    let level = LEVELS.none;

    const token = readCookie(req);
    if (token) {
      const found = await Session.find(hashToken(token));
      const now = Date.now();
      if (found && found.expires_at > now && !found.disabled) {
        req.user = { id: found.id, username: found.username, display_name: found.display_name || '', role: found.role };
        level = LEVELS[found.role] ?? LEVELS.none;
        req.actor = { type: 'user', id: found.id, username: found.username, role: found.role };
        // Sliding expiry, written at most once a day (a SQLite write rewrites the whole file)
        if (found.expires_at - now < SESSION_MS - DAY) await Session.extend(found.session_id, now + SESSION_MS);
      } else if (found && found.expires_at <= now) {
        await Session.delete(found.session_id);
      }
    }

    if (!req.settings.login_enabled) {
      const anonymous = LEVELS[req.settings.anonymous_access] ?? LEVELS.read;
      level = Math.max(level, anonymous);
    }
    req.access = levelName(level);
    next();
  } catch (error) {
    next(error);
  }
}

// What a request needs: reading, changing data, or administration
export function requiredLevel(method, path) {
  if (/^\/api\/(users|settings|backup)(\/|$)/.test(path)) return 'admin';
  return ['GET', 'HEAD'].includes(method) ? 'read' : 'write';
}

const OPEN_PATHS = [/^\/api\/health$/, /^\/api\/auth\//];

export function authorize(req, res, next) {
  const path = req.baseUrl + req.path; // mounted under /api, so req.path alone has lost the prefix
  if (req.method === 'OPTIONS' || !path.startsWith('/api/') || OPEN_PATHS.some((pattern) => pattern.test(path))) return next();
  const needed = requiredLevel(req.method, path);
  if (LEVELS[req.access] >= LEVELS[needed]) return next();
  if (!req.user && req.settings.login_enabled) return res.status(401).json({ error: 'Sign in to continue.', code: 'login_required' });
  return res.status(403).json({ error: needed === 'admin' ? 'Only administrators can do this.' : 'Your account is read-only.', code: 'forbidden' });
}

// ---- slowing down password guessing ---------------------------------------------------------------------------
// Per username and kept in memory, so each replica counts on its own: a deterrent, not a guarantee
const failures = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 8;

export function loginBlockedFor(username, now = Date.now()) {
  const entry = failures.get(username);
  if (!entry || now - entry.first > WINDOW_MS) return 0;
  return entry.count >= MAX_FAILURES ? Math.ceil((entry.first + WINDOW_MS - now) / 1000) : 0;
}

export function recordLoginFailure(username, now = Date.now()) {
  const entry = failures.get(username);
  if (!entry || now - entry.first > WINDOW_MS) failures.set(username, { count: 1, first: now });
  else entry.count += 1;
  if (failures.size > 5000) failures.clear();
}

export const clearLoginFailures = (username) => failures.delete(username);
export const resetLoginThrottle = () => failures.clear();
