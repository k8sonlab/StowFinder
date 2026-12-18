import express from 'express';
import { Identity, ROLES, Session, User } from '../models/auth.js';
import { oidcSettings } from '../utils/oidc.js';
import { USERNAME_PATTERN, hashPassword, validatePassword } from '../utils/auth.js';
import { sendError } from '../utils/httpErrors.js';

const router = express.Router();

const bad = (res, message, status = 400) => res.status(status).json({ error: message });

// Login must never be left without anybody who can sign in as an administrator
async function wouldLoseLastAdmin(req, id) {
  return req.settings.login_enabled && (await User.countActiveAdmins(id)) === 0;
}

router.get('/', async (req, res) => {
  try {
    const linked = await Identity.emailsByUser(oidcSettings().issuer);
    res.json((await User.getAll()).map((user) => ({ ...user, google_email: linked.has(user.id) ? linked.get(user.id) : null })));
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/', async (req, res) => {
  try {
    const username = String(req.body?.username ?? '').trim().toLowerCase();
    const { password, role } = req.body ?? {};
    if (!USERNAME_PATTERN.test(username)) return bad(res, 'The username can use letters, digits and . _ @ - (up to 64 characters).');
    if (!ROLES.includes(role)) return bad(res, `The access level must be one of: ${ROLES.join(', ')}.`);
    const problem = validatePassword(password);
    if (problem) return bad(res, problem);
    if (await User.getByUsername(username)) return bad(res, 'That username is already taken.', 409);
    res.status(201).json(await User.create({ username, role, password_hash: await hashPassword(password) }));
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/:id', async (req, res) => {
  try {
    const user = await User.getById(req.params.id);
    if (!user) return bad(res, 'Account not found', 404);
    const { role, disabled, password } = req.body ?? {};
    const changes = {};
    if (role !== undefined) {
      if (!ROLES.includes(role)) return bad(res, `The access level must be one of: ${ROLES.join(', ')}.`);
      changes.role = role;
    }
    if (disabled !== undefined) changes.disabled = Boolean(disabled);
    if (password !== undefined) {
      const problem = validatePassword(password);
      if (problem) return bad(res, problem);
      changes.password_hash = await hashPassword(password);
    }
    const stopsBeingAdmin = (changes.role !== undefined && changes.role !== 'admin') || changes.disabled === true;
    if (user.role === 'admin' && stopsBeingAdmin && await wouldLoseLastAdmin(req, user.id)) {
      return bad(res, 'Login is on, so at least one active administrator must remain.', 409);
    }
    const updated = await User.update(user.id, changes);
    // A new password, or switching the account off, ends its sessions at once
    if (changes.password_hash !== undefined || changes.disabled === true) await Session.deleteForUser(user.id);
    res.json(updated);
  } catch (error) {
    sendError(res, error);
  }
});

// Removes the link to a Google account, for example when someone lost access to theirs
router.delete('/:id/identity', async (req, res) => {
  try {
    await Identity.unlink(req.params.id, oidcSettings().issuer);
    res.json({ message: 'Google account unlinked' });
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const user = await User.getById(req.params.id);
    if (!user) return res.json({ message: 'Account deleted' });
    if (user.role === 'admin' && await wouldLoseLastAdmin(req, user.id)) {
      return bad(res, 'Login is on, so at least one active administrator must remain.', 409);
    }
    await User.delete(user.id);
    res.json({ message: 'Account deleted' });
  } catch (error) {
    sendError(res, error);
  }
});

export default router;
