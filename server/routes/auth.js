import express from 'express';
import { Identity, User, Session } from '../models/auth.js';
import { oidcEnabled, oidcSettings, providerName } from '../utils/oidc.js';
import {
  clearLoginFailures, currentSessionHash, endSession, hashPassword, loginBlockedFor, recordLoginFailure,
  startSession, validatePassword, verifyPassword
} from '../utils/auth.js';
import { requireContentType } from '../utils/requireContentType.js';
import { sendError } from '../utils/httpErrors.js';

const router = express.Router();
// A JSON body forces a CORS preflight, so another website cannot sign someone in or out through a hidden form
const jsonOnly = requireContentType(['application/json']);

const normalize = (username) => String(username ?? '').trim().toLowerCase();

// What the web app needs to know on every start: is a login needed, and who am I
router.get('/session', async (req, res) => {
  try {
    const linked = req.user && oidcEnabled() ? await Identity.forUser(req.user.id, oidcSettings().issuer) : null;
    res.json({
      login_enabled: req.settings.login_enabled,
      anonymous_access: req.settings.anonymous_access,
      access: req.access,
      user: req.user,
      // Sign in with Google: is it set up, and is this account linked to one
      oidc: { enabled: oidcEnabled(), provider: oidcEnabled() ? providerName() : null, linked_email: linked ? linked.email || '' : null }
    });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/login', jsonOnly, async (req, res) => {
  try {
    const username = normalize(req.body?.username);
    const password = req.body?.password;
    const wait = loginBlockedFor(username);
    if (wait) {
      res.setHeader('Retry-After', String(wait));
      return res.status(429).json({ error: 'Too many failed attempts. Try again later.' });
    }
    const user = typeof password === 'string' && username ? await User.getByUsername(username) : null;
    const valid = await verifyPassword(password ?? '', user?.password_hash);
    if (!user || !valid || Number(user.disabled)) {
      recordLoginFailure(username);
      return res.status(401).json({ error: 'Wrong username or password.' });
    }
    clearLoginFailures(username);
    await startSession(req, res, user.id);
    await User.touchLogin(user.id);
    req.actor = { type: 'user', id: user.id, username: user.username, role: user.role };
    res.json({ user: { id: user.id, username: user.username, role: user.role } });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/logout', async (req, res) => {
  try {
    await endSession(req, res);
    res.json({ message: 'Signed out' });
  } catch (error) {
    sendError(res, error);
  }
});

// Change your own password; every other device is signed out
router.post('/password', jsonOnly, async (req, res) => {
  try {
    if (!req.user) return res.status(401).json({ error: 'Sign in to continue.', code: 'login_required' });
    const { current_password: current, new_password: next } = req.body ?? {};
    const full = await User.getByUsername(req.user.username);
    if (!(await verifyPassword(current ?? '', full?.password_hash))) return res.status(400).json({ error: 'The current password is wrong.' });
    const problem = validatePassword(next);
    if (problem) return res.status(400).json({ error: problem });
    await User.update(req.user.id, { password_hash: await hashPassword(next) });
    await Session.deleteForUser(req.user.id, currentSessionHash(req));
    res.json({ message: 'Password changed' });
  } catch (error) {
    sendError(res, error);
  }
});

export default router;
