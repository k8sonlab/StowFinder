import express from 'express';
import { BackupError, createBackup, parseBackup, restoreBackup } from '../utils/backup.js';
import { sendError } from '../utils/httpErrors.js';
import { BINARY_TYPES, requireContentType } from '../utils/requireContentType.js';

const router = express.Router();

const timestamp = () => new Date().toISOString().replace(/[:.]/g, '-').replace(/-\d{3}Z$/, '');

// Download a JSON snapshot of all inventory data
router.get('/', async (req, res) => {
  try {
    const backup = await createBackup({ includeAccounts: req.query.accounts === '1' });
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="inventory-backup-${timestamp()}.json"`);
    res.send(JSON.stringify(backup));
  } catch (error) {
    sendError(res, error);
  }
});

// Replace all inventory data with the contents of an uploaded backup.
// The file is sent as raw bytes so the global JSON parser's small size limit does not apply.
router.post('/restore', requireContentType(BINARY_TYPES), express.raw({ type: () => true, limit: '200mb' }), async (req, res) => {
  try {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ error: 'No backup file was uploaded.' });
    }
    const includeAccounts = req.query.accounts === '1';
    const backup = parseBackup(req.body);
    const restored = await restoreBackup(backup, { includeAccounts });
    // Replacing the accounts ends every session, including the one that asked for the restore
    res.json({ message: 'Backup restored', restored, accounts_restored: includeAccounts });
  } catch (error) {
    if (error instanceof BackupError) return res.status(400).json({ error: error.message });
    console.error('Backup restore failed:', error);
    res.status(400).json({ error: 'The backup could not be restored. Your existing data was not changed.' });
  }
});

export default router;
