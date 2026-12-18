import express from 'express';
import { Identity, User } from '../models/auth.js';
import { readCookie, startSession, isSecureRequest } from '../utils/auth.js';
import { writeAudit } from '../utils/audit.js';
import { sendError } from '../utils/httpErrors.js';
import {
  STATE_COOKIE, beginAuthorization, finishAuthorization, oidcEnabled, oidcSettings, stateCookie, unpackState
} from '../utils/oidc.js';

const router = express.Router();

// Where the browser lands afterwards. The app uses hash routes, so messages travel in the hash.
const back = (mode, error) => (mode === 'link'
  ? `/#/settings${error ? `?oidc_error=${error}` : '?oidc=linked'}`
  : error ? `/#/login?error=${error}` : '/#/items');

const clearState = (req, res) => res.append('Set-Cookie', stateCookie('', isSecureRequest(req), 0));

function audit(req, entry) {
  writeAudit({
    request_id: req.id,
    resource: 'session',
    actor: req.actor ?? { type: 'anonymous', ip: req.socket?.remoteAddress },
    ...entry,
    details: { provider: 'oidc', ...entry.details }
  });
}

// Step 1: send the browser to the provider. mode=login signs in; mode=link ties the provider account to the signed-in user.
router.get('/start', async (req, res) => {
  const mode = req.query.mode === 'link' ? 'link' : 'login';
  if (!oidcEnabled()) return res.redirect(back(mode, 'google_off'));
  if (mode === 'link' && !req.user) return res.redirect(back('login', 'login_first'));
  try {
    const { url, cookie } = await beginAuthorization(req, { mode, userId: req.user?.id ?? null });
    res.append('Set-Cookie', stateCookie(cookie, isSecureRequest(req)));
    res.redirect(url);
  } catch (error) {
    console.error('Could not start the OpenID sign-in:', error);
    res.redirect(back(mode, 'google_failed'));
  }
});

// Step 2: the provider sends the person back with a code, which the server exchanges for who they are.
router.get('/callback', async (req, res) => {
  const saved = unpackState(readCookie(req, STATE_COOKIE));
  clearState(req, res);
  const mode = saved?.mode === 'link' ? 'link' : 'login';
  const fail = (error, reason, details = {}) => {
    audit(req, { action: mode === 'link' ? 'auth.oidc_link' : 'auth.oidc_login', outcome: 'failure', status: 302, reason, details });
    res.redirect(back(mode, error));
  };
  if (!oidcEnabled()) return fail('google_off', 'OpenID sign-in is not configured');
  if (!saved || req.query.error) return fail(saved ? 'google_failed' : 'expired', saved ? 'The provider refused or the person cancelled' : 'Missing or expired sign-in attempt');

  let who;
  try {
    who = await finishAuthorization(req, saved);
  } catch (error) {
    console.error('OpenID sign-in failed:', error?.message);
    return fail('google_failed', 'The provider response was not valid');
  }
  const details = { email: who.email };

  try {
    const known = await Identity.find(who.issuer, who.subject);
    if (mode === 'link') {
      if (!req.user || req.user.id !== saved.userId) return fail('login_first', 'The session changed while linking');
      if (known && known.user_id !== req.user.id) return fail('google_taken', 'That Google account belongs to another account', details);
      if (!known) {
        await Identity.unlink(req.user.id, who.issuer); // replaces an earlier link of the same account
        await Identity.link({ userId: req.user.id, ...who });
      }
      audit(req, { action: 'auth.oidc_link', outcome: 'success', status: 302, resource_id: req.user.id, details });
      return res.redirect(back('link'));
    }

    const user = known && await User.getById(known.user_id);
    if (!user) return fail('google_not_linked', 'No account is linked to this Google account', details);
    if (user.disabled) return fail('account_disabled', 'The linked account is disabled', { ...details, username: user.username });
    await startSession(req, res, user.id);
    await User.touchLogin(user.id);
    req.actor = { type: 'user', id: user.id, username: user.username, role: user.role };
    audit(req, { action: 'auth.oidc_login', outcome: 'success', status: 302, resource_id: user.id, details });
    res.redirect(back('login'));
  } catch (error) {
    console.error('OpenID sign-in could not be completed:', error);
    fail('google_failed', 'Internal error');
  }
});

// Remove the link of your own account (you still have your password)
router.delete('/link', async (req, res) => {
  try {
    if (!req.user) return res.status(401).json({ error: 'Sign in to continue.', code: 'login_required' });
    await Identity.unlink(req.user.id, oidcSettings().issuer);
    res.json({ message: 'Google account unlinked' });
  } catch (error) {
    sendError(res, error);
  }
});

export default router;
