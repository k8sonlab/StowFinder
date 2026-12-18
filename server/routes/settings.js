import express from 'express';
import { AppSettings, User } from '../models/auth.js';
import { ANONYMOUS_LEVELS } from '../utils/auth.js';
import { sendError } from '../utils/httpErrors.js';

const router = express.Router();

router.get('/', (req, res) => {
  res.json(req.settings);
});

router.put('/', async (req, res) => {
  try {
    const { login_enabled: loginEnabled, anonymous_access: anonymous } = req.body ?? {};
    if (anonymous !== undefined && !ANONYMOUS_LEVELS.includes(anonymous)) {
      return res.status(400).json({ error: `Access without login must be one of: ${ANONYMOUS_LEVELS.join(', ')}.` });
    }
    if (loginEnabled !== undefined && typeof loginEnabled !== 'boolean') {
      return res.status(400).json({ error: 'login_enabled must be true or false.' });
    }
    if (loginEnabled === true && (await User.countActiveAdmins()) === 0) {
      return res.status(409).json({ error: 'Create an administrator account before turning login on.' });
    }
    if (loginEnabled !== undefined) await AppSettings.set('login_enabled', loginEnabled);
    if (anonymous !== undefined) await AppSettings.set('anonymous_access', anonymous);
    res.json(await AppSettings.getAll());
  } catch (error) {
    sendError(res, error);
  }
});

export default router;
