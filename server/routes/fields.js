import express from 'express';
import { CategoryField } from '../models/customCategories.js';
import { migrateAndDeleteField } from '../models/categoryMove.js';
import { sendApiError } from '../utils/httpErrors.js';

// Field definitions and their dropdown options. Listing and creating fields is under /api/categories/:id/fields.
const router = express.Router();

const forced = (req) => req.query.force === 'true' || req.query.force === '1';

// Dropdown options come first so "options" is never read as a field id
router.put('/options/:optionId', async (req, res) => {
  try {
    const field = await CategoryField.updateOption(req.params.optionId, req.body || {});
    if (!field) return res.status(404).json({ error: 'Option not found' });
    res.json(field);
  } catch (error) {
    sendApiError(res, error);
  }
});

router.delete('/options/:optionId', async (req, res) => {
  try {
    const result = await CategoryField.removeOption(req.params.optionId, { force: forced(req) });
    if (!result) return res.status(404).json({ error: 'Option not found' });
    if (result.inUse) return res.status(409).json({ error: 'Items use this value. Confirm to clear it from them.', in_use: result.inUse });
    res.json({ message: 'Option deleted' });
  } catch (error) {
    sendApiError(res, error);
  }
});

router.get('/:id', async (req, res) => {
  try {
    const field = await CategoryField.getById(req.params.id);
    if (!field) return res.status(404).json({ error: 'Field not found' });
    res.json(field);
  } catch (error) {
    sendApiError(res, error);
  }
});

router.put('/:id', async (req, res) => {
  try {
    const field = await CategoryField.update(req.params.id, req.body || {});
    if (!field) return res.status(404).json({ error: 'Field not found' });
    res.json(field);
  } catch (error) {
    sendApiError(res, error);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const result = await CategoryField.delete(req.params.id, { force: forced(req) });
    if (!result) return res.status(404).json({ error: 'Field not found' });
    if (result.inUse) return res.status(409).json({ error: 'Items have values for this field. Confirm to delete them too.', in_use: result.inUse });
    res.json({ message: 'Field deleted' });
  } catch (error) {
    sendApiError(res, error);
  }
});

// Deletes a field after moving its values to another field of the category, or into the items' notes
router.post('/:id/migrate-delete', async (req, res) => {
  try {
    res.json(await migrateAndDeleteField(req.params.id, req.body || {}));
  } catch (error) {
    sendApiError(res, error);
  }
});

router.post('/:id/options', async (req, res) => {
  try {
    const field = await CategoryField.addOption(req.params.id, req.body?.value, req.body?.sort_order);
    if (!field) return res.status(404).json({ error: 'Field not found' });
    res.status(201).json(field);
  } catch (error) {
    sendApiError(res, error);
  }
});

export default router;
